/**
 * dsh-subscriptions-sandbox-shim 插件入口。
 *
 * DSH 0.3 通过 prepareCall 返回的 stream 派发订阅请求。启动及适配器更新
 * 时同步包装,路由移除或插件卸载时恢复仍由本插件持有的方法。
 */
import z from '@deepseek-ai/schemastery';
import { wrapPrepareCall } from './strip.js';

export const name = 'dsh-subscriptions-sandbox-shim';

export const inject = ['llm'];

export const Config = z.object({
  /** 生效的 provider 路由(与 dsh-plugin-subscriptions 注册的路由名一致)。 */
  providers: z.array(z.string()).default(['codex', 'grok']),
  /** 出站:从发送给模型的工具 schema 剥离升级字段。 */
  stripSchema: z.boolean().default(true),
  /** 入站:从模型返回的工具调用 arguments 剥离升级字段。 */
  stripOutput: z.boolean().default(true),
  /** 出站:清理 Responses 历史中角色非法或无配对的工具块。 */
  stripHistory: z.boolean().default(true),
});

export function apply(ctx, config) {
  const installed = new Map();
  const syncAdapters = () => {
    const active = new Set();
    for (const provider of config.providers) {
      let registration;
      try {
        registration = ctx.llm.registration(provider);
      } catch {
        // 尚未注册(NO_ADAPTER),等下一次 adapters-updated。
        continue;
      }
      if (typeof registration.adapter?.prepareCall === 'function') active.add(registration.adapter);
    }
    for (const [adapter, patch] of installed) {
      if (active.has(adapter)) continue;
      patch.restore();
      installed.delete(adapter);
    }

    let wrappedAny = false;
    for (const adapter of active) {
      const original = adapter.prepareCall;
      if (original === installed.get(adapter)?.wrapped) continue;
      const hadOwnMethod = Object.hasOwn(adapter, 'prepareCall');
      const wrapped = wrapPrepareCall(original, config);
      adapter.prepareCall = wrapped;
      installed.set(adapter, {
        wrapped,
        restore() {
          if (adapter.prepareCall !== wrapped) return;
          if (hadOwnMethod) adapter.prepareCall = original;
          else delete adapter.prepareCall;
        },
      });
      wrappedAny = true;
    }
    if (wrappedAny && ctx.logger !== undefined) {
      ctx.logger.info(`[${name}] wrapped adapter(s) for: ${config.providers.join(', ')}`);
    }
  };
  ctx.effect(() => () => {
    for (const patch of installed.values()) patch.restore();
    installed.clear();
  });
  ctx.on('llm/adapters-updated', syncAdapters);
  syncAdapters();
}
