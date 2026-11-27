## Context

现场（2026-11-27）与代码核对的结论：

**缺陷 1，`/unbind` 后换绑。** `/bind` 的入口内路径是 `rebindArchivedChatForBind`（先改绑）再 `ensureGroup`/`ensureTopic`。`ensure*` 里的 `checkExplicitBindLocked` 对“显式 W ≠ 群行 W”无条件抛 `EXPLICIT_PARENT_CONFLICT`，**不看入口是否已 stopped**；唯一例外是改绑前置步骤发现原 W 已归档。所以 `stopped` 的入口对其它 W `/bind` 是真被拒。回执（`/unbind`、已停止的普通 at）又只提“对同一个会话重新 /bind”，与所有者预期不一致。

**缺陷 2，`-w` 不生效。** `-w` 是附在**普通 at** 上的前缀参数（不是 `/bind` 的参数），按已注册、目录可用的工作区**标题**精确匹配，语义见规范“首次 at 可用 -w 指定工作区”：未绑定入口 → 在该工作区新建 W；已绑定且工作区相同 → 当普通消息投递；已绑定且工作区不同 → 拒绝并回执；已停止入口 → 与普通消息一样被拒绝。规范和实现在这一点上一致。真机现象的根因在解析：持久层里这条投递的正文是 `@<显示名>-w assistant …`，显示名后没有空格。`withoutLeadingMentions` 对已知显示名要求其后是空白或结尾，不满足后退回 `@\S+`，把 `<显示名>-w` 整体吞掉，余下 `assistant …` 读成普通文字。于是没有 `workspaceName`，消息按 default workspace 自动建了 W，`-w assistant` 留在正文里，且没有任何回执。第一次尝试发在 `stopped` 入口，被 `retired-endpoint` 拒绝，回执不提 `-w`。

## Goals / Non-Goals

**Goals:**

- `/unbind` 之后的群本体入口可以 `/bind` 到任意合格的工作主会话（换绑），且走与管理面改绑 / 首次绑定同一条路径。
- 其余跨 W `/bind` 的拒绝语义不变，且回执给出真实可行的出路。
- 粘连写法的 `-w` 与控制命令被正确识别；`-w` 在任何不适用的情形都有明确回执，不静默忽略。
- 不改持久层格式，不需要迁移。

**Non-Goals:**

- 不让 `-w` 能改绑已绑定的入口（所有者已决定，见“已决定”）。
- 不让话题里的 `-w` 带动整群换 W；不让 `-w` 复活因来源 W 归档而退休的入口。
- 不让话题带动整群换 W。
- 不改管理面（它仍只在原 W 已归档时提供“改绑到其他会话”）。
- 不处理 mention 渲染成其它形态的情况，只处理显示名后缺空白。

## Decisions

### D1：stopped 群本体的换绑 = 现有 `rebindChat` + 现有同 W 重新启用，不另起事务

`bindEntry` 先调 `rebindChatForBind`，再走原来的 `ensureGroup` / `ensureTopic`：

1. 群行 `stopped` 且 `/bind` 发在群本体、显式 W 与群行 W 不同、显式 W 通过与普通 `/bind` 相同的校验（`resolveWorkSession`：子会话、locus 主会话、不存在、已归档均拒绝）→ 调 `rebindChat`，其 fence 为刚读到的群行 `{locusId, revision}`，带内部标记 `fromStoppedGroup`。这个标记只在 bind 路径设置，**用 `stopped` 代替“原 W 已归档”作为所有者已放手的证明**；管理面仍不设，所以管理面改绑仍要求原 W 已归档。
2. `rebindChat` 沿用 D6 的全部步骤：加群锁、复核 fence、校验目标、无 current 投递（否则 `LOCUS_BUSY`）、`beginProvisioning('rebind')`、目标 W 已有 active M 则复用，没有则新建 M 与协作空间（目标 W 的 M 不可用时先整 W 迁移）、`resetChat({toM, workspaceId, reboundFrom: 原 W, clearDefaultQa: true})`。
3. 群行在 `resetChat` 里按规则“`stopped` 保持 `stopped`，但 `accessMode` 重置为 `read-only`、`revision + 1`”，所以改绑后群行属于新 W 但仍是 `stopped`。随后 `ensureGroup` 看到同一个 W，走**原有**的同 W 重新启用：新预留 `sessionId`、`not-created`、`read-only`。同群非 `stopped` 的话题行已被 `resetChat` 重置为 `not-created`，`stopped` 的话题行保持 `stopped`。
4. 结果的 `rebound`/`reboundCause = 'unbound'`/`reboundResetTopics` 交给回执。

**为什么不加一个“改绑并启用”的新事务**：原子性听上去更好，但会给仓储契约加新参数，并让“改绑后的群行状态”出现第二套定义。已归档来源下对 `stopped` 群行的 `/bind` 今天就是这两步（改绑后群行仍 `stopped`，再重新启用），行为已被既有场景覆盖。保持同一路径，换绑与首次绑定 / 管理面改绑不会出现语义分叉。

**安全不变量（fail closed）：**

- 两步之间的中间态是“群行属于新 W 的 M 且 `stopped`”。`stopped` 的行不服务任何消息、不收授权 at，所以窗口里没有任何投递能进入新 W。第二步失败（崩溃或写入错误），重发同一 `/bind <新 W>` 就是“同一 W 的 `/bind` 重新启用”，收敛，且不再新建 M（复用已配对的 M）。
- 整群 current 投递由 `resetChat` 在事务内复查，哪怕 current 在**话题**行上也 `LOCUS_BUSY`；群行保持 `stopped`，没有创建 M 或协作空间。
- fence 用群行 `{locusId, revision}`：从读到 `stopped` 到事务提交之间，群行任何变化（含被别的路径重新启用）都会 `LOCUS_CONFLICT`，不会对一个已不是 `stopped` 的行套用“所有者已放手”的证明。
- 目标 W 的校验在任何外部创建之前，错误码与普通 `/bind` 相同。拒绝时群行保持 `stopped`，无副作用。
- W 与 M 的配对关系完全沿用 `ensureLocusMain` / `locus_mains`：W 只留在来源工作区，M 与协作空间建在 `DSH Pet` 工作区，同一 W 至多一个 active M；旧 W 的配对、M 与协作空间不被改动，协作条目不迁移。
- 只有所有者（allowlist）在该入口内的 `/bind` 才能让 `stopped` 入口重新服务；普通 at、迁移、归档恢复都不能。

**为什么只允许群本体**：话题行不持有 W / M，它的 W 就是所在群的 W。从话题里换 W 等于让一个话题带动整群（含其它话题）重置，范围超出这条消息的所有者预期；话题里 `/bind` 另一个 W 仍然拒绝，回执指向群聊。

**同群话题随整群重置**：这是现有 `resetChat` 的语义（改绑 / 迁移同样如此），不是新增行为。新点在于旧 W 可能仍然在用，所以话题里可能有正在服务旧 W 的入口。缓解：有 current 投递就拒绝；回执写明被重置的话题数与“不继承历史”。是否要更保守（有仍在服务的话题就拒绝）见“需要所有者拍板”。

### D2：`reboundFrom` 与首投前言

换绑后群行带 `reboundFrom = 原 W`，管理面照常显示“改绑自”，首次新建子会话时的首投前言照常追加来历说明。说明里原来写“另一个已归档的会话”，对 `/unbind` 后离开一个在用 W 的情形不成立，改为“另一个会话”（相应规范场景同步）。

### D3：回执按入口种类区分，并说真话

| 场景 | 群本体 | 话题 |
|---|---|---|
| `/unbind` 成功 | 绑回原会话即恢复，绑其它工作会话即换绑，旧子会话历史不继承 | 同一会话可重新 `/bind`；话题内不能换绑，要换绑请在群聊操作 |
| 已停止入口的普通 at（allowlist） | 三条出路：`-w <工作区名> <工作要求>`、`/bind` 原会话恢复、`/bind` 其它会话换绑；启用后从只读开始 | 只提同一会话 `/bind`，其余去群聊（不提 `-w`） |
| 已停止入口收到格式正确的 `-w` | 不回执：准入放行，在指定工作区新建 W 或恢复原 W 并启用（D6），正文作为首条投递 | 前缀“本次 -w 没有生效（话题内不能用 -w 换工作区，也不能换绑）”，并指向群聊 |
| 已停止入口收到格式错误的 `-w` | 前缀“本次 -w 没有生效（用法：…）”，其后同普通 at | 同上（话题文案） |
| 跨 W `/bind` 被拒 | “先在本入口 /unbind，再 /bind 新会话即可换绑”（该出路现在成立），仍提管理面 | “话题内不能改绑，要换绑请在群聊（话题之外）先 /unbind 再 /bind” |
| `-w` 与群工作区冲突 | “-w 只用于尚未绑定的入口，不能改绑；先在群聊里 /unbind，再发 -w <工作区名> <工作要求>，或 /bind 目标工作区里的工作会话” | 同左（话题入口请在群聊操作） |

旧规范明确写过“MUST NOT 再使用‘请先解除后再绑定’”，因为当时 `/unbind` 之后确实绑不了别的 W，那句话是假的。本变更使它成立，所以对群本体可以重新使用；对话题仍然不成立，所以话题回执不使用。`/unbind` 回执和停止提示由 `control.ts` 的 `unbindReceiptText`、`pipeline.ts` 的 `renderLocusUnavailableReply` 集中产生，并按 `threadId` 区分。

### D4：mention 紧贴命令时的识别（缺陷 2 的修复）

`withoutLeadingMentions` 对**已知**显示名（事件 `mentions` 里的）：其后是空白、结尾，或任意非空白字符都算边界；唯一例外是显示名末字符与下一个字符都是 ASCII 字母数字下划线，此时不拆（`@Pet` 不在 `@Pete` 里匹配），回退到未知 mention 的 `@\S+` 规则。理由：已知名来自平台事件，不是猜的；CJK 名字后紧跟 CJK 正文本来就无法用空白判界。仍然只在**开头** mention 之后识别命令。

剥离 `-w <名>` 后的投递正文：`head`（开头空白 + mention + 其后空白）与 `tail`（工作要求）之间若两边都没有空白，补一个空格，避免“显示名”与“请…”粘成一个词元；原文有空白时完全保持原样（沿用规范“其余空白保持原样”）。

**为什么不是新加一个 `-w` 兜底解析**：问题在 mention 剥离，不在 `-w` 语法；同一缺陷同样影响 `@<显示名>/bind` 等所有控制命令，修在剥离函数才能一次覆盖。

### D5：`-w` 的语义（所有者 2026-11-27 拍板后）

- 它是附在普通 at 上的前缀参数，不是 `/bind` 的参数；按工作区**标题**精确匹配（区分大小写，不含空白）。
- 未绑定入口：在该工作区新建 W 并建立入口（auto）。
- 已绑定入口：群行 W 所在工作区相同 → 当普通消息投递（去掉 `-w`）；不同 → 拒绝并回执，**不**改绑、不投递、不改行（拍板项 3：不提供确认后改绑，只给 /unbind → `-w` 或 /bind 的出路）。
- **已停止的群本体**：等同未绑定入口，见 D6。
- 已停止的话题 / 停止群里的新话题 / 因来源 W 归档而退休的入口：拒绝并回执“本次 -w 没有生效”。
- 名字找不到 / 重名 / 参数缺失：回执原因或用法（既有行为）。
- 文档评论入口不识别 `-w`（既有行为）。

### D6：已停止群本体上的 `-w` = 新建（或恢复）W + 既有换绑 + 同 W 重新启用

**链路**（每一环都复用已有机制，没有新状态机）：

1. **准入**（`admission.ts`）：`retired` 且 allowlist 且合法 `-w` 且端点是群本体（无 `threadId`）且 resolver 的 reason 不是 `source-archived` → 放行并带 `stoppedRestart`（`needsInitialization = false`）。话题端点、归档退休、格式错误、非 allowlist 仍照旧拒绝。resolver 对 `stopped` 行返回无 reason 的 `retired`，归档退休返回 `source-archived`，所以“所有者放手”与“来源被归档”可分。
2. **渠道控制器**（`channel/locus-controller.ts`）：`resolveLocus` 读 `resolveCurrent` 抛 `endpoint-stopped`（或 stopped 行下 W 已归档时的 `source-archived`）且准入带了 `stoppedRestart` 时，才把 `fromStopped` 传给 `ensureForDelivery`；工作区名照旧在任何改动前解析一次。
3. **解析层**（`resolution.ts`）：`fromStopped` 且行为 stopped 群行时，把本来终止的 stopped 交给 provisioning，而不是拒绝。其余终止态不变。
4. **LocusController.ensureEntry({fromStopped, workspaceId})** → `startStoppedGroup`：不在群锁内先读群行（`rebindChat`、`ensureGroup` 各自加锁，锁不可重入）；只有读到 stopped 群行才动手，否则落回普通修复路径（该路径的工作区核对照旧拦住“群行在服务且工作区不同”）。
   - **同工作区且原 W 可用**：`ensureGroup({parentSessionId: 原 W})`，即“对同一会话 /bind 即恢复”（`reenableRow`）。**不新建 W。**
   - **否则**：`rebindChatLocked({createWorkIn, fromStoppedGroup})`，即现有 `rebindChat`，目标 W 由本操作在**它自己的** `kind = rebind` provisioning 内用未绑定入口 `-w` 的同一函数 `createAutoWorkSession` 创建；随后 `ensureGroup({parentSessionId: 新 W})` 同 W 重新启用。
5. 之后 `ensureEntry` 照常走普通修复（`classify`：M 不可用则整 W 迁移；核对工作区），再返回，渠道继续把剥掉 `-w` 的正文作为首条投递，和未绑定入口的 `-w` 一致。

**为什么新 W 要建在 `rebindChat` 内部，而不是“先建 W 再调 `rebindChat`”**：先建就需要单独的 provisioning 操作，而 `beginProvisioning` 对同一端点的未终结操作拒绝，第二个 `rebind` 操作会和它冲突；改成先 complete 再 rebind 又会让提交前失败时 W 成为孤儿。放进同一个操作后，W、M、协作空间都登记在同一个操作的 `resources` 里，提交前任何失败由现有 `failOperation` 回收，提交后失败保留并交给已提交操作恢复。`createAutoWorkSession` 之前先做 stopped / fence / “无 current 投递”检查，所以最常见的拒绝（忙）不会创建任何东西；事务内的 `resetChat` 仍复查。

**同工作区的语义：恢复原 W。** 选择理由：
- 与“对同一会话 `/bind` 即恢复”对称，所有者对“这个工作区里的这件事”的预期是继续，而不是并行出现第二个 W；
- 若在同一工作区再建一个 W，原 W 会在侧栏里无人问津且仍占着 M 与协作空间，是静默孤立；
- 代价是所有者想要“同工作区的全新 W”时拿不到：此时用 `/bind` 一个新建好的工作会话即可，路径存在。
- 原 W 已归档或缺失时无法恢复，才在该工作区新建；原 W **读不出来**（不是归档）时拒绝，因为新建会可能孤立一个活着的 W。
- 比较的是群行的 `workspaceId`（W 所在工作区 id）与 `-w` 解析出的工作区 id，与已绑定入口的 `-w` 同一比较口径。

**fail closed 与收敛：**
- 重新启用之前群行是 `stopped`，不服务任何消息。换绑已提交、重新启用失败时，群行停在新 W 下且为 `stopped`；同一条 `-w` 再发时群行的工作区正是 `-w` 的工作区且新 W 可用，落入“恢复”分支，**不再新建 W**。
- 提交前失败（新建 W / M / 空间、`rebindChat` 本身）由 `failOperation` 回收本操作新建的资源；群行仍是原 W 的 `stopped`，重发收敛为一个新 W。
- 失败回执附“入口仍处于已停止状态，没有服务任何消息；再发一次同样的 -w 消息可重试”（仅当失败后群行确实仍是 stopped）。
- 话题随整群重置（拍板项 1），有 current 投递（含话题）`LOCUS_BUSY`。

**没有成功回执**：`-w` 成功后只有普通的“已接受”反应，没有“已换绑、重置了 N 个话题”这类回执（`/bind` 有）。新 W 的首投前言照常带“改绑自”说明，子会话知道来历。是否加成功回执见“残留问题”。

## Risks / Trade-offs

- **换绑会重置同群仍在服务的话题**（D1）：与现有改绑 / 迁移语义一致，有 current 投递即拒绝，回执披露数量。→ 所有者已确认保持现状（见“已决定”）。
- **两步非原子**（D1）：中间态 fail closed，重发即收敛；与已归档来源路径一致。
- **边界规则放宽**（D4）：已知名之后任意字符都算边界，可能让 `@<显示名>/bind x`（用户本意是命令）被识别——这正是目标；ASCII 单词内部不拆限制了误切。命令仍只在开头 mention 之后识别，且全部仍需 allowlist。
- **`-w` 对已绑定入口仍不能改绑**：用户可能再次遇到“-w 没换工作区”，但现在总有明确回执与出路（先 /unbind，再 `-w`），不再静默。
- **已停止群本体 `-w` 的两步非原子**（D6）：中间态 fail closed，重发恢复新 W，收敛。
- **同工作区恢复原 W 可能出乎“想要全新 W”的预期**（D6）：已写入回执与帮助，要全新 W 用 `/bind` 新会话。
- **话题回执的“请在群聊操作”**：话题里无法换绑是结构限制，不是疏忽；回执说明它。

## Migration Plan

无持久层改动，无数据迁移，无新错误码（沿用 `EXPLICIT_PARENT_CONFLICT`、`WORKSPACE_CONFLICT`、`LOCUS_BUSY`）。部署即生效；回退只需还原代码，已发生的换绑结果是普通 v20 行（`reboundFrom` 已有字段），无需清理。

## 已决定（所有者，2026-11-27）

1. **换绑 stopped 群本体时，同群仍在服务的话题一并重置。** 保持现状（与现有改绑 / 迁移一致，有 current 投递即拒绝，回执写明数量）。
2. **已停止的入口收到 `@bot -w <工作区名> <正文>`：等同未绑定入口**，在指定工作区新建工作会话并启用入口。实现见 D6。范围与 `/bind` 换绑一致：只对群本体的 stopped 群行生效；话题内、停止的是话题而群行在服务、整群有 current 投递、工作区匹配不到或有歧义，仍拒绝并给真实出路。`-w` 指向原 W 所在工作区时恢复原 W（D6）。
3. **已绑定入口用 `-w` 指向其它工作区：不提供确认后改绑**，只给 /unbind → `-w` 或 /bind 的出路。保持现状。

## 残留问题（待所有者确认）

- `-w` 在已停止群本体上成功后没有“已换绑 / 已恢复、重置了 N 个话题”的成功回执（`/bind` 有）。是否补一条控制回执？需要把重启结果沿 `ensureForDelivery` 带回渠道层。
- 同工作区恢复原 W 的取舍（D6）是我定的，倾向与所有者拍板时的“倾向恢复”一致，请确认。
