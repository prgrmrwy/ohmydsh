# CHANGELOG

## 0.2.0 — 2026-12-13

- 运行体兼容范围改为 `>=0.3.0-rc.1 <0.4.0-0`。使用 DSH 0.2 的用户请保留上一版本。
- 清洗接点迁至 `adapter.prepareCall(provider, model, signal)` 返回的 `stream`，沿用原适配器选定的账号和模型能力。保留 schema、历史和工具调用流清洗及非目标路由透传，卸载时复原 `prepareCall`。
- DSH `0.3.0-rc.1` 对字段齐全的同等或较窄权限请求按 no-op 处理，只有较窄的 `sandbox_permissions` 时仍可能报 `SANDBOX_ESCALATION_INVALID_ARGUMENT`。shim 仅限 `danger-full-access` + `approval: never` 启用，受限环境必须禁用，以保留合法的较宽权限申请和审批。
- Codex 0.9.12 可为孤立调用补 `unknown outcome`。shim 继续过滤 Responses 历史中的孤立调用和结果。

## 0.1.1 (2026-08-19)

- 修复被中断 subagent 的 settlement notice 把子会话末尾 `tool-call` 注入父会话后,subscriptions Responses 翻译器将其误序列化为无配对 `function_call`,导致 Codex HTTP 400 (`No tool output found for function call ...`)。
- 在 adapter 请求边界删除孤立 tool-call/tool-result blocks,不改正常成对历史和非目标 provider。

## 0.1.0 (2026-08-19)

- 初始版本:适配器边界两层剥离(schema 出站 + arguments 入站),provider 路由可配置,默认 `codex`/`grok`。
- 解决 dsh-plugin-subscriptions issue #7 在 `danger-full-access` + `approval: never` 部署下的 `not strictly wider` 反复失败。
