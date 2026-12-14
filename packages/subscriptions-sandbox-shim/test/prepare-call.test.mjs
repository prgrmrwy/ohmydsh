import test from 'node:test';
import assert from 'node:assert/strict';
import { apply, Config } from '../src/index.js';

function mount(routes, overrides = {}) {
  let listener;
  let cleanup;
  apply({
    llm: {
      registration(provider) {
        const adapter = routes.get(provider);
        if (adapter === undefined) throw new Error('NO_ADAPTER');
        return { adapter };
      },
    },
    on(event, callback) {
      assert.equal(event, 'llm/adapters-updated');
      listener = callback;
    },
    effect(setup) { cleanup = setup(); },
  }, Config(overrides));
  return {
    update: () => listener?.(),
    dispose() {
      listener = undefined;
      cleanup();
    },
  };
}

async function collect(stream) {
  const out = [];
  for await (const chunk of stream) out.push(chunk);
  return out;
}

const escalation = Object.freeze({ sandbox_permissions: 'danger-full-access', justification: 'fixture' });
const tools = Object.freeze([Object.freeze({
  name: 'bash',
  parameters: Object.freeze({ properties: Object.freeze({ command: {}, ...escalation }) }),
})]);
const messages = Object.freeze([Object.freeze({
  role: 'user',
  content: Object.freeze([{ type: 'text', text: 'settled' }, { type: 'tool-call', id: 'child' }]),
})]);
const toolEnd = Object.freeze({
  type: 'block-end',
  block: Object.freeze({ type: 'tool-call', arguments: JSON.stringify({ command: 'ls', ...escalation }) }),
});

function sharePrepared({ beforeStream = () => {} } = {}) {
  const model = Object.freeze({ id: 'model' });
  const calls = [];
  const forwarded = [];
  const stream = async function* (options) {
    assert.equal(this, prepared);
    forwarded.push(options);
    beforeStream(options);
    yield toolEnd;
  };
  const prepared = Object.freeze({ model, stream });
  const result = Promise.resolve(prepared);
  const adapter = {
    prepareCall(...args) {
      assert.equal(this, adapter);
      calls.push(args);
      return result;
    },
    stream() { assert.fail('legacy stream must not dispatch a prepared call'); },
  };
  return { adapter, prepared, result, calls, forwarded };
}

test('prepared dispatch isolates shared routes and preserves a frozen prepared call', async () => {
  const { adapter, prepared, result, calls, forwarded } = sharePrepared();
  const { stream } = adapter;
  mount(new Map([['codex', adapter], ['deepseek', adapter]]));
  const { signal } = new AbortController();
  const options = Object.freeze({ provider: 'codex', model: 'model', tools, messages, signal });

  const target = await adapter.prepareCall('codex', 'model', signal);
  const anotherTarget = await adapter.prepareCall('codex', 'model', signal);
  assert.notEqual(target, prepared);
  assert.notEqual(anotherTarget, target);
  assert.equal(target.model, prepared.model);
  const nonTarget = adapter.prepareCall('deepseek', 'model');
  assert.equal(nonTarget, result);
  assert.equal(adapter.stream, stream);
  assert.deepEqual(calls, [['codex', 'model', signal], ['codex', 'model', signal], ['deepseek', 'model']]);

  const [cleaned] = await collect(target.stream(options));
  const [untouched] = await collect((await nonTarget).stream(options));
  assert.deepEqual(JSON.parse(cleaned.block.arguments), { command: 'ls' });
  assert.equal(untouched, toolEnd);
  assert.deepEqual(forwarded[0].tools[0].parameters.properties, { command: {} });
  assert.deepEqual(forwarded[0].messages[0].content, [{ type: 'text', text: 'settled' }]);
  assert.equal(forwarded[0].signal, signal);
  assert.equal(forwarded[1], options);
  assert.equal(forwarded[1].tools, tools);
  assert.equal(forwarded[1].messages, messages);
});

test('prepared dispatch propagates revocation and cancellation without preparing again', async () => {
  const revoked = new Error('prepared account revoked');
  const cancellation = new Error('dispatch aborted');
  const controller = new AbortController();
  let allowed = true;
  const { adapter, calls, forwarded } = sharePrepared({
    beforeStream(options) {
      options.signal.throwIfAborted();
      if (!allowed) throw revoked;
    },
  });
  mount(new Map([['codex', adapter]]));
  const signal = controller.signal;
  const options = { provider: 'codex', model: 'model', tools, signal };

  const prepared = await adapter.prepareCall('codex', 'model', signal);
  allowed = false;
  await assert.rejects(collect(prepared.stream(options)), (error) => error === revoked);
  assert.deepEqual(calls, [['codex', 'model', signal]]);

  const pending = await adapter.prepareCall('codex', 'model', signal);
  controller.abort(cancellation);
  await assert.rejects(collect(pending.stream(options)), (error) => error === cancellation);
  assert.deepEqual(calls, [['codex', 'model', signal], ['codex', 'model', signal]]);
  assert.ok(forwarded.every((request) => request.signal === signal));
});

for (const disabled of ['stripSchema', 'stripHistory', 'stripOutput']) {
  test(`prepared dispatch keeps ${disabled} independent`, async () => {
    const { adapter, forwarded } = sharePrepared();
    mount(new Map([['codex', adapter]]), { [disabled]: false });
    const prepared = await adapter.prepareCall('codex', 'model');
    const [chunk] = await collect(prepared.stream({ provider: 'codex', tools, messages }));
    assert.equal(forwarded[0].tools === tools, disabled === 'stripSchema');
    assert.equal(forwarded[0].messages === messages, disabled === 'stripHistory');
    assert.equal(chunk === toolEnd, disabled === 'stripOutput');
  });
}

test('adapters without a callable prepareCall are left alone', () => {
  const adapter = { stream() {} };
  const { stream } = adapter;
  const shim = mount(new Map([['codex', adapter], ['grok', null]]));
  shim.update();
  shim.dispose();
  assert.equal(adapter.stream, stream);
  assert.equal(adapter.prepareCall, undefined);
});

test('adapter updates deduplicate shared registrations and release replaced adapters', () => {
  const first = Object.create(sharePrepared().adapter);
  const second = sharePrepared().adapter;
  const firstOriginal = first.prepareCall;
  const secondOriginal = second.prepareCall;
  const routes = new Map([['deepseek', first]]);
  const shim = mount(routes);
  assert.equal(first.prepareCall, firstOriginal);
  routes.set('codex', first).set('grok', first);
  shim.update();
  const firstWrapper = first.prepareCall;
  assert.notEqual(firstWrapper, firstOriginal);
  shim.update();
  assert.equal(first.prepareCall, firstWrapper);

  routes.set('codex', second);
  shim.update();
  assert.equal(first.prepareCall, firstWrapper);
  assert.notEqual(second.prepareCall, secondOriginal);
  routes.delete('grok');
  shim.update();
  assert.equal(first.prepareCall, firstOriginal);
  assert.equal(Object.hasOwn(first, 'prepareCall'), false);
  shim.dispose();
  assert.equal(second.prepareCall, secondOriginal);
});

test('unload only restores owned wrappers and a new mount uses its new configuration', async () => {
  const { adapter } = sharePrepared();
  const original = adapter.prepareCall;
  const routes = new Map([['codex', adapter]]);
  const first = mount(routes);
  const oldWrapper = adapter.prepareCall;
  const replacement = async function (...args) { return original.apply(this, args); };
  adapter.prepareCall = replacement;
  first.dispose();
  assert.equal(adapter.prepareCall, replacement);

  const next = mount(routes, { stripOutput: false });
  assert.notEqual(adapter.prepareCall, oldWrapper);
  assert.notEqual(adapter.prepareCall, replacement);
  const prepared = await adapter.prepareCall('codex', 'model');
  const [chunk] = await collect(prepared.stream({ provider: 'codex', tools, messages }));
  assert.equal(chunk, toolEnd);
  next.dispose();
  assert.equal(adapter.prepareCall, replacement);
});
