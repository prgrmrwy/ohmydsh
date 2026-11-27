## 1. 基线

- [x] 1.1 记录 `packages/dsh-pet` 的 tsc 错误数（30，均为与本次无关的 zod 重复类型）与相关套件的当前结果（10 个文件 383 个测试全绿）

## 2. mention 紧贴命令（缺陷 2 根因）

- [x] 2.1 Write failing tests in `packages/dsh-pet/test/locus-admission.test.ts`: 「显示名与 -w 之间没有空格」「显示名与控制命令之间没有空格」「有空格时正文间距保持原样」「ASCII 名字不会在更长的词元里被拆开」「非 allowlist 成员的粘连写法同样被拒」（确认因功能缺失而失败）
- [x] 2.2 Implement `withoutLeadingMentions` 的已知名边界与 `-w` 剥离后的正文间距（`host/locus/admission.ts`，做法见 design D4）使 2.1 通过

## 3. 已停止入口的回执（缺陷 1、2）

- [x] 3.1 Write failing tests in `test/channel-pipeline.test.ts`、`test/locus-control.test.ts`: 「群本体停止提示说明恢复与换绑」「话题停止提示只说同一会话与群聊」「`-w`（含粘连与长写法）在已停止入口回执‘没有生效’」「普通消息不提 `-w`」「非 allowlist 无回执」「群本体 / 话题 `/unbind` 回执」（确认失败原因是文案缺失）
- [x] 3.2 Implement `renderLocusUnavailableReply`（按群本体 / 话题与 `-w` 区分）、`unbindReceiptText`（`host/channel/pipeline.ts`、`host/locus/control.ts`）使 3.1 通过

## 4. stopped 群本体换绑（缺陷 1）

- [x] 4.1 Write failing tests in `test/locus-unbind-rebind.test.ts`（fake 与真实 v20 仓储各跑一遍）: 「已停止的群本体 /bind 另一个活 W 即换绑」「同群话题随整群换绑」「目标 W 已有 active M 时复用」「同一 W 只重启」「active 群行仍拒绝且不解析目标」「话题内 /bind 仍拒绝」「停止的话题仍拒绝」「current 投递 LOCUS_BUSY」「目标不合格与普通 bind 同样拒绝」「换绑与重新启用之间失败 fail closed 并可收敛」「管理面改绑仍要求原 W 已归档」「已归档来源的入口内改绑不变」
- [x] 4.2 Implement `LocusController.bindEntry`、`rebindChatForBind`、`rebindChat` 的 `fromStoppedGroup`（`host/locus/controller.ts`），`index.ts` 的 bind 接线改走 `bindEntry`；更新 `test/locus-rebind.test.ts` 对改名后接口的引用，使 4.1 通过
- [x] 4.3 Write failing tests、Implement 回执：跨 W 拒绝按群本体 / 话题区分、换绑成功回执（含被重置的话题数）、`-w` 冲突文案（`test/locus-control.test.ts`、`test/locus-controller.test.ts`；`host/locus/control.ts`、`host/locus/controller.ts`、`host/channel/locus-controller.ts`）
- [x] 4.4 改绑首投前言去掉“已归档的”（`test/locus-delivery-prompt.test.ts`；`host/locus/context.ts`）

## 5. 已停止群本体上的 `-w`（拍板项 2）

- [x] 5.1 Write failing tests: `test/locus-admission.test.ts`「-w on a stopped group body」（放行、粘连、话题 / 归档退休 / 格式错误 / 非 allowlist 仍拒、durable resolver 判定）
- [x] 5.2 Implement `admitCommon` 的 `stoppedRestart`（`host/locus/admission.ts`）、`NormalizedLocusAdmission` 与 `resolveLocus` 的 `fromStopped`（`host/channel/locus-controller.ts`）、`ensureForDelivery` 对 stopped 群行放行（`host/locus/resolution.ts`）
- [x] 5.3 Write failing tests in `test/locus-unbind-rebind.test.ts`（fake 与真实 v20 仓储各一遍）: 「新建 W 换绑成功」「话题随整群重置」「同工作区恢复原 W」「原 W 已归档时新建」「原 W 读不出来则拒绝」「话题内拒绝」「群行在服务时拒绝」「busy」「工作区不存在」「无工作区」「换绑已提交后失败收敛」「提交前失败回收并收敛」
- [x] 5.4 Implement `LocusController.ensureEntry({fromStopped})`、`startStoppedGroup`、`rebindChatLocked` 的 `createWorkIn`（`host/locus/controller.ts`）、`index.ts` 接线
- [x] 5.5 端到端 `test/locus-stopped-workspace-start.test.ts`（真实渠道控制器 + resolution + provisioning + v20 仓储）: 首条正文送达且不含 `-w`、三种写法、同工作区恢复、名字找不到、话题拒绝、非 allowlist、普通 at 仍拒、失败后同一条 `-w` 收敛
- [x] 5.6 回执与帮助表：`renderLocusUnavailableReply`（群本体三条出路、格式错误 `-w`、话题）、`unbindReceiptText`、`-w` 冲突文案、命令表 `workspace` 描述（`test/channel-pipeline.test.ts`、`test/locus-control.test.ts`、`test/locus-controller.test.ts`、`test/locus-admission.test.ts`）

## 6. 验证

- [x] 6.1 `npx vitest run`（packages/dsh-pet 全量）：3644 通过、2 失败（`expression-packaging`、`loader-composition`，既有，依赖 `npm run build` 的 `lib/`）、4 跳过
- [x] 6.2 `npx tsc --noEmit -p packages/dsh-pet`：错误数仍为 30，没有新增
- [x] 6.3 `npx openspec validate locus-rebind-and-workspace-flag --strict`

## 7. 收尾（由 lead / 所有者执行）

- [x] 7.1 所有者对三项拍板（2026-11-27）已写入 design「已决定」；第 2 项的实现见第 5 节
- [ ] 7.2 真机验收：`dsh build` → `ws prepare-preview` → 在预览里复现 `/unbind` → `/bind` 另一会话、`@bot-w assistant …`（无空格）、已停止入口发 `-w`
- [ ] 7.3 归档本 change，把 delta 合入 `openspec/specs/pet-locus-collaboration/spec.md`（归档前确认被 MODIFIED 的四个 requirement 在当前 spec 中未被其它 change 改动）
