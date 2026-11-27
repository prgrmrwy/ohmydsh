## Why

2026-11-27 10:41–10:44 真机验收（飞书群，bot 显示名含中文）暴露两个控制面缺陷：

1. **`/unbind` 之后不能换绑。** 群里 `@bot /unbind`，回执说“在本入口对同一个会话重新 /bind 即可重新启用”。所有者随后想把这个群换到另一个工作会话，得到的是“只能 /bind 原来那个会话”。所有者的预期很直接：unbind 就是解除绑定，之后应能绑到任意工作会话。当前规范与实现把 `stopped` 入口的出路限定为“同一个 W”，跨 W 的 `/bind` 一律 `EXPLICIT_PARENT_CONFLICT`（除非原 W 已归档），而回执文案也只提了这一条路。**这是真被拒，不是回执措辞误导。**
2. **`-w <工作区>` 不生效。** 所有者发 `@bot -w assistant …`，第二次 bot 打了完成表情并回复，却没有落到 `assistant` 工作区。持久层证据：该消息在一个**新群**里被当成普通首次 at，按 default workspace 自动建了 W，`-w assistant` 原样留在子会话收到的正文里。根因不是名字匹配或规范缺失，而是**显示名与 `-w` 之间没有空格**：`@<显示名>-w assistant …`。解析时已知显示名要求其后必须是空白，匹配失败后退回 `@\S+`，把“显示名-w”整个吞掉，`-w` 被当成普通文字，没有任何报错。同一缺陷也会让 `@<显示名>/bind …` 失效。第一次 `-w` 发在已 `stopped` 的入口，得到的是不提 `-w` 的“已停止服务”。

## What Changes

- **stopped 的群本体可换绑**：群本体的群行为 `stopped` 时，在群本体 `/bind <另一个在用的 W>` 按新绑定处理——复用现有“改绑到其他会话”（`resetChat`）把整群改绑到新 W，再复用现有同 W 重新启用，群行原地重建（新 `sessionId`、`accessMode = read-only`、`locusId` 不变、旧子会话历史不继承、`reboundFrom` 为原 W）。同群仍在服务的话题入口随整群重置（回执写明数量）。有 current 投递时 `LOCUS_BUSY`。
- **其余跨 W `/bind` 仍然拒绝**：群行 `active` / `not-created` / `invalid`；`/bind` 发在话题里（话题不能带动整群换 W）；停止的话题而群行在用；目标 W 不合格。拒绝回执改为给出真实出路（群本体“先 /unbind 再 /bind”，话题“请在群聊操作”）。
- **mention 与命令之间可以没有空格**：已知显示名其后紧邻任意非空白字符也算边界（ASCII 单词内部不拆）。`-w` 剥离后在 mention 与正文之间保证有一个空白。
- **回执改写**：`/unbind` 回执、已停止入口的普通 at 提示、跨 W 拒绝、`-w` 冲突、换绑成功回执——按群本体 / 话题区分，说明“绑回原会话即恢复，绑其它工作会话即换绑”；已停止入口收到 `-w`（含格式错误）明确回执“本次 -w 没有生效”。
- **已停止的群本体上 `-w` 等同未绑定入口**（所有者 2026-11-27 拍板）：allowlist 所有者在群本体发 `-w <工作区名> <正文>`，群行为 `stopped` 时，在该工作区新建工作会话并启用入口（复用现有 `rebindChat` + 同 W 重新启用，新 W 在同一个 rebind 操作内创建）；`-w` 指向原 W 所在工作区且原 W 可用时恢复原 W；正文作为首条投递；话题内、群行仍在服务、有 current 投递、工作区匹配不到、来源 W 归档所致退休仍拒绝，fail closed 且重发收敛。
- **已绑定入口的 `-w` 语义不变**：只用于尚未绑定的入口（auto 建立）或与群行 W 同一工作区的消息；不改绑（所有者拍板：不提供确认后改绑）。不同工作区的冲突回执改为“先 /unbind，再发 -w 或 /bind 目标工作区里的工作会话”，不再指向只在 W 已归档时才可用的管理面。
- 改绑首投前言去掉“已归档的”（群也可以离开一个在用的 W）。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `pet-locus-collaboration`：改写“入口建立统一为一条路径”（跨 W `/bind`）、“换绑与归档按层处理”（stopped 入口）、“首次 at 可用 -w 指定工作区”（冲突与 stopped 回执）、“投递 prompt 的首投前言与逐次档位声明”（改绑说明措辞）；新增“mention 与命令之间可以没有空格”“停止入口的回执说明恢复与换绑两条路”。

## Impact

- 代码（`packages/dsh-pet/src`）：`host/locus/admission.ts`（mention 边界、投递正文、帮助表、`stoppedRestart` 准入）、`host/locus/controller.ts`（`bindEntry`、`rebindChatForBind`、`rebindChat` 的 `fromStoppedGroup`、冲突文案）、`host/locus/control.ts`（回执）、`host/channel/pipeline.ts`（停止回执）、`host/channel/locus-controller.ts`（`-w` 冲突文案）、`host/locus/context.ts`、`host/locus/resolution.ts`（措辞、`fromStopped` 放行）、`index.ts`（bind 接线改走 `bindEntry`）。
- 持久层：**无格式变更，无迁移**；沿用 v20 的 `rebindChat`、`reenableRow`。
- API：`LocusController.rebindArchivedChatForBind` 改名为 `rebindChatForBind`（返回 `{result, cause}`），新增 `bindEntry`；`RebindChatRequest` 增加仅 bind 路径使用的可选 `fromStoppedGroup`；`EnsureEntryRequest` 增加 `fromStopped`，`EnsureLocusForDeliveryInput` 同；新增内部 `RebindToNewWorkRequest`（`createWorkIn`）。管理面改绑仍要求原 W 已归档。
- 管理面文案“stopped 行：在该入口对同一来源会话重新 /bind 可重新启用”仍然成立，本变更不改。
