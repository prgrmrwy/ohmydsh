# Verify: locus-dispatch-idle-work

## 自动化测试（2026-11-26，worktree `session-0616ac67…-loc`，提交 `46feee3f`）

- `packages/dsh-pet` 全量 `npx vitest run`：3548 通过，2 失败，4 跳过。失败的两个是 `loader-composition`、`expression-packaging`：它们需要 `lib/client.js`，而该 worktree 共享依赖缓存里有重复的 zod，tsc 报 30 个既有错误，`npm run build` 因此失败。改动前同样是这 30 个错误。主 checkout 的 tsc 为 0 错误。
- 相关套件全部通过：`locus-work-history`、`locus-ask-first`、`ledger-prompt`、`ledger-track-feedback`、`todo-dispatch`、`locus-delivery-prompt`、`collab-todo-lifecycle`，以及新增的 `todo-auto-accept`。
- `openspec validate locus-dispatch-idle-work --strict` 通过；`npm run check:artifacts` 通过。

## 部署

- 经 `scripts/ws-merge.mjs` 快进合入 main（`9c8571be` → `46feee3f`）。
- 主 checkout 连续执行 `dsh build`，最终一次报「no changes」。所有者重启 Host 后验收。

## 现场验收（2026-11-27，所有者执行，Locus「magpie 机器管理」群）

| 场景 | 工作会话 | 结果 |
|---|---|---|
| 工作会话空闲时，群里提问记录里没有的事实，locus 请工作会话代查 | `session-d2cc7ee8…` | 符合预期 |
| 工作会话正在跑自动受理的待办时，判为空闲、转问并在其后作答；空闲时登记的待办被自动受理 | `session-982deb6b…` | 符合预期 |
| 有人与工作会话交互时判为忙、不打扰，子会话请求代查后登记待办；人工轮次结束后待办串行自动受理 | `session-982deb6b…` | 符合预期 |

验收中发现的两个问题不属于本 change，另行处理：`/unbind` 后无法换绑到其他会话；`-w` 指定工作区不生效。

## 缺失产物

`review`、`test-plan` 未产出，所有者同意（2026-11-27）在缺失情况下归档。
