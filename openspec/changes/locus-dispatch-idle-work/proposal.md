## Why

2026-11-26 的「[locus] magpie 机器管理」现场（locus 主会话 `session-0616ac67…`，第 6 轮）：群里问 lark-agent-bridge 的 agent type 取值。工作会话当时只在处理一条所有者受理的待办，没有人在与它交互。但 `locus_work_history` 报 `unknown`，locus 主会话按「未知即忙」回复"请自查"。子会话自己查不到，就在群里回答"入口只读、登不上机器"，又登记了一条没人接的补充待办。原因：

1. 待办跟进以 `user` 来源注入，被当成人工轮次；
2. 空闲要求"在内存中 + 无任何进行中轮次 + 队列为空"，DSH 卸载的空闲会话、只在处理待办或协作消息的会话都被判为 `unknown`；
3. 子会话在"请自查"之后没有请求代查的路径，只能拒绝；
4. 待办只能由所有者点受理才开工。

## What Changes

- `locus_work_history` 状态改为 `idle` / `busy` / `unknown`：只有进行中的人工轮次或队列里有人发的消息才算 `busy`；待办跟进（按固定首行识别）与协作轮次不算人工交互；已卸载且日志闭合算 `idle`。待办跟进轮次在记录里标为「待办跟进」。
- locus 主会话：空闲时请工作会话回答，记录里没有就请它只读查证；不能因为自己只读就回复"请自查"。忙或未知时回复"请自查"要附原因。子会话请求代查时跳过第 2、3 步。
- 子会话：自查看不到时，不能以只读为由拒绝。要再次请求代查；仍不可行就登记待办，并如实说明已交接。
- 新增工作会话安静时的自动受理：串行受理最早的 `open` 待办，与所有者受理走同一条链路，不设开关（所有者 2026-11-26 决定）。跟进正文注明是自动受理，不可逆操作先问本机用户。

## Impact

- 代码：`packages/dsh-pet/src/host/collab/locus-tools.ts`、`host/ledger/{dispatch,auto-accept,prompt}.ts`、`host/locus/context.ts`、`host/tools.ts`、`host/collab/naming.ts`、`src/index.ts`。
- 规范：`pet-locus-collaboration`（找答案顺序与状态定义）、`pet-locus-intent-triage`（代查回退、自动受理、已受理路径）。
- 风险：群成员登记的写操作会在没人交互时自动进入 danger-full-access 的工作会话。这一点由所有者明确接受；缓解措施是在跟进正文中提示并保留工作会话自身的权限上限。
