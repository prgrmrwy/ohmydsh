---
name: dsh-sandbox-notes
description: DSH 文件沙箱与权限升级笔记，涵盖 sandbox_permissions 参数、升级错误和策略切换。
whenToUse: 文件或命令操作被沙箱拒绝、出现 SANDBOX_ESCALATION_INVALID_ARGUMENT 或旧版 not strictly wider 报错、会话审批或文件策略发生变化时。
---

# DSH 沙箱避坑笔记(dsh-sandbox-notes)

## DSH 0.3.0-rc.1 的升级参数语义

- 字段齐全的同等或较窄权限请求按 no-op 处理，工具按当前策略执行。
- 单独传较窄的 `sandbox_permissions`，缺少 `justification` 时，仍可能报 `SANDBOX_ESCALATION_INVALID_ARGUMENT`。
- 合法的较宽权限请求走当前审批流程。需要这条路径的部署必须禁用 shim。
- 旧版 `not strictly wider` 报错源于 core 的静态工具 schema 与执行时的严格更宽检查。见 [dsh-plugin-subscriptions issue #7](https://github.com/V1ki/dsh-plugin-subscriptions/issues/7)。

## 铁律(每次工具调用前默念)

1. **默认不带 `sandbox_permissions` 参数**。当前会话的 file policy 是什么就做什么操作;只有被真实拒绝才考虑升级。
2. **升级的唯一合法场景**:命令返回 `[sandbox: file access denied under <mode> mode]`(真实拒绝)时,重试一次——带**最窄的足够权限**(`workspace-write` 优先,不够再 `danger-full-access`)+ 一句话 justification。不要预判性升级。
3. **按当前策略纠正参数后再重试**。旧版报 `not strictly wider`，或新版因单独传较窄权限报 `SANDBOX_ESCALATION_INVALID_ARGUMENT` 时，若当前模式已覆盖操作所需权限，移除 `sandbox_permissions` 和 `justification` 再试。
4. **approval prompts disabled 时永不带**:此时 denial 是终局,升级必被拒。
5. **策略会中途变化**:会话进行中 approval policy(file policy)可能从 `ask` / `workspace-write` 切到 `never` / `danger-full-access`(用户操作)。每次调用前留意 runtime context 快照里的当前策略;带参数的旧习惯在切换后立即失效。
6. 若连续出现同一参数错误,**先停手分析**(读报错、读当前策略),不要原样重试。

## 2026-08-19 事故实例

- 场景:commit push 前 `git status` / `git diff` 连续失败 10+ 次,全部报 "sandbox escalation ... not strictly wider";
- 原因:之前 `dsh build` 被沙箱拒绝后成功升级过一次(danger-full-access),此后所有 git 调用仍携带 `sandbox_permissions` 参数,策略已切到 danger-full-access,任何携带都失败;
- 绕过:所有调用移除 `sandbox_permissions` 字段 → 立即恢复正常;
- 教训:被批准过一次升级 ≠ 后续调用需要带参数;参数只在"被拒→升级"的那一次出现。

## 部署侧缓解

- `dsh-subscriptions-sandbox-shim` 只包装 `adapter.prepareCall(provider, model, signal)` 返回的 `stream`，沿用原适配器选定的账号和模型能力。默认清洗 codex/grok 的出站 schema、Responses 历史和入站工具参数，其他 provider 原样透传。卸载时复原 `prepareCall`。
- Codex 0.9.12 自身可为孤立调用补 `unknown outcome`。shim 会在协议转换前过滤 Responses 历史中的孤立调用和结果。
- **仅在 `danger-full-access` + `approval: never` 下启用**。受限环境必须禁用整个 shim，否则合法的较宽权限请求会被清洗，无法进入审批。
