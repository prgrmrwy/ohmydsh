## 1. 状态判定

- [x] 1.1 `extractWorkTurns` 记录轮次来源（人工 / 待办跟进）、边界异常和进行中轮次来源
- [x] 1.2 `classifyWorkStatus` 三值状态；`queuedInputHasHuman`；`readLive` 返回 `humanQueued`
- [x] 1.3 记录中的待办跟进标为「待办跟进」；工具描述更新

## 2. 提示词

- [x] 2.1 `LOCUS_ANSWER_PROCEDURE` 第 4 步与代查跳步
- [x] 2.2 子会话 `INFO_EXCHANGE_RULE` 与 `INTENT_TRIAGE_GUIDANCE` 的代查回退和自动受理表述
- [x] 2.3 协作空间 purpose 文案

## 3. 自动受理

- [x] 3.1 `FOLLOW_UP_HEADER` / `isFollowUpText`；跟进正文区分来源
- [x] 3.2 `createTodoAutoAccepter`
- [x] 3.3 在 `index.ts` 接线：登记后、工作会话 `turn/end` 后触发

## 4. 验证

- [x] 4.1 单测：`locus-work-history`、`locus-ask-first`、`ledger-prompt`、`ledger-track-feedback`、新增 `todo-auto-accept`
- [x] 4.2 主 checkout `dsh build` 后现场验收（2026-11-27，所有者执行）：空闲时代查、跑待办时仍判空闲并转问、有人交互时判忙并登记待办、待办串行自动受理均符合预期（工作会话 session-982deb6b…；session-d2cc7ee8… 上暴露的 unbind 后换绑与 `-w` 问题另行处理）
- [ ] 4.3 归档时把 delta 合入 `openspec/specs/`
