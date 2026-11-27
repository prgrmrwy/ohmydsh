## D1 状态三值与判定

`classifyWorkStatus(extraction, live)`：

- 日志轮次边界不一致 → `unknown`。
- 不在内存：日志闭合 → `idle`，有未闭合轮次 → `unknown`。
- 在内存：进行中轮次为人工 → `busy`；队列不可读 → `unknown`；队列有人发的消息 → `busy`；否则 `idle`。进行中的待办跟进、协作唤醒、来源不明的轮次都不算人工交互。

"人发的消息" = `source.kind === 'user'` 且不是待办跟进；来源读不出按人处理（宁可判忙）。`readLive` 改为返回 `humanQueued`，由 `queuedInputHasHuman` 计算。

## D2 待办跟进的识别

跟进仍以 `user` 来源注入（保持原生轮次语义），用 Host 组装的固定首行 `FOLLOW_UP_HEADER` 识别。人手打这行只会让自己的轮次被当作可调度，最坏结果是一条协作提问排在它后面，不构成越权。

## D3 自动受理

`createTodoAutoAccepter`：每次只受理最早一条 `open` 待办，同一工作会话串行执行，派发前再检查一次是否安静。

"安静"比 `idle` 更严：要求没有任何进行中的轮次且队列为空，或会话未加载。这样上一条跟进还在跑时不会继续往里塞，也不依赖工作会话标完成。

触发时机：登记成功后、配对工作会话每次 `turn/end` 后，各延迟 1.5s 再执行，等 agent 状态落定。复用 `acceptTodo(itemId, deps, 'auto')`，失败语义与所有者受理一致。

## D4 提示词

找答案顺序（`LOCUS_ANSWER_PROCEDURE`，每条询问与开场说明共用）与子会话规则（`INFO_EXCHANGE_RULE`、`INTENT_TRIAGE_GUIDANCE`）按 proposal 修改。已存在的 locus 主会话下一条询问即生效；子会话下一次投递生效。
