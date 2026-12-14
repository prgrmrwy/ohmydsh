# dsh-subscriptions-sandbox-shim

[English](README.md) · 简体中文

<!-- problem -->
DSH `0.3.0-rc.1` 将字段齐全的同等或较窄权限请求视为 no-op，工具按当前策略执行。只传较窄的 `sandbox_permissions`、缺少 `justification` 时，仍可能报 `SANDBOX_ESCALATION_INVALID_ARGUMENT`。

本插件在 `danger-full-access` + `approval: never` 部署中，清洗订阅 provider（默认 ChatGPT/Codex、Grok）工具面上的 `sandbox_permissions` 和 `justification`。历史上的 `not strictly wider` 报错见 [dsh-plugin-subscriptions issue #7](https://github.com/V1ki/dsh-plugin-subscriptions/issues/7)。

## 作用与语义

shim 调用已注册适配器的 `prepareCall(provider, model, signal)`，只包装其返回的 `stream`，沿用原适配器选定的账号和模型能力。非目标 provider 的请求和流原样透传。

1. **出站 schema** 从发给模型的工具 `parameters` 中删除两个字段。
2. **入站工具参数** 在工具调用块收口时，从合法 JSON `arguments` 中删除两个键。
3. **Responses 历史** 在协议转换前删除孤立调用和结果，包括中断子会话复制到父会话 settlement notice 中的未完成调用。工具结果无论以内容块还是独立工具消息表示，已配对的调用和结果都会保留。`dsh-plugin-subscriptions` 0.9.12 的 Codex 自身可为孤立调用补 `unknown outcome` 结果。

## 配置

| 字段 | 默认 | 说明 |
|---|---|---|
| `providers` | `['codex', 'grok']` | 生效的 provider 路由；`claude` 可加入 |
| `stripSchema` | `true` | 出站剥离开关 |
| `stripOutput` | `true` | 入站剥离开关 |
| `stripHistory` | `true` | 出站 Responses 历史角色与配对保护 |

示例（manifest 覆盖）：

```yaml
- id: subscriptions-sandbox-shim
  name: dsh-subscriptions-sandbox-shim
  config:
    providers: [codex, grok, claude]
    stripOutput: true
```

## ⚠ 部署形态约束

仅在 `danger-full-access` + `approval: never` 部署中启用 shim。受限环境必须禁用整个 shim，以保留合法的较宽权限请求及审批流程。

## 移除

<!-- section: removal -->
切换到受限部署前先禁用 shim。卸载时从 manifest 删除条目，执行 sync 后重启。shim 卸载时会还原适配器原有的 `prepareCall`。

## 开发

```sh
npm test          # node --test test/（纯逻辑单测，零外部依赖）
```

`test/assembler.test.mjs` 会动态引用 `~/.dsh/profiles/web/node_modules/@deepseek-ai/dsh-llm` 验证与 BlockAssembler 的集成；未安装时该用例自动 skip。
