# dsh-subscriptions-sandbox-shim

English · [简体中文](README.zh.md)

<!-- problem -->
DSH `0.3.0-rc.1` treats a complete sandbox escalation request for the current mode or a narrower mode as a no-op and runs the tool under the current policy. A narrower `sandbox_permissions` value sent without its `justification` can still fail with `SANDBOX_ESCALATION_INVALID_ARGUMENT`.

The shim removes `sandbox_permissions` and `justification` from the tool surface of subscription providers (by default ChatGPT/Codex and Grok) in `danger-full-access` + `approval: never` deployments. The original `not strictly wider` failure is tracked in [dsh-plugin-subscriptions issue #7](https://github.com/V1ki/dsh-plugin-subscriptions/issues/7).

## What it does

The shim delegates to the registered adapter's `prepareCall(provider, model, signal)` and wraps only the returned `stream`. That stream uses the account and model capabilities selected by the original adapter. Non-target provider requests and streams pass through unchanged.

1. **Outbound schema** removes both fields from the tool `parameters` sent to the model.
2. **Inbound tool arguments** removes both keys from valid JSON tool-call `arguments` at block end.
3. **Responses history** drops unpaired tool calls and results before protocol translation, including unfinished child tool calls copied into a parent-session settlement notice. The guard preserves matching pairs whether the result is a content block or a separate tool message. Codex in `dsh-plugin-subscriptions` 0.9.12 can itself synthesize an `unknown outcome` result for an orphan.

## Configuration

| Field | Default | Description |
|---|---|---|
| `providers` | `['codex', 'grok']` | Provider routes the shim applies to; `claude` can be added |
| `stripSchema` | `true` | Outbound stripping switch |
| `stripOutput` | `true` | Inbound stripping switch |
| `stripHistory` | `true` | Outbound Responses history role and pairing guard |

Example (manifest override):

```yaml
- id: subscriptions-sandbox-shim
  name: dsh-subscriptions-sandbox-shim
  config:
    providers: [codex, grok, claude]
    stripOutput: true
```

## ⚠ Deployment constraint

Enable the shim only in `danger-full-access` + `approval: never` deployments. In restricted deployments, disable the entire shim. This preserves legitimate requests for wider permissions and the approval flow.

## Removal

<!-- section: removal -->
Disable the shim before switching to a restricted deployment. To uninstall, delete the manifest entry, sync, and restart. Unloading the shim restores the adapter's original `prepareCall`.

## Development

```sh
npm test          # node --test test/ (pure-logic unit tests, zero external dependencies)
```

`test/assembler.test.mjs` dynamically imports `~/.dsh/profiles/web/node_modules/@deepseek-ai/dsh-llm` to verify integration with the BlockAssembler; that case skips itself automatically when it is not installed.
