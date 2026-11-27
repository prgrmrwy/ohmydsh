## MODIFIED Requirements

### Requirement: 入口建立统一为一条路径

auto、Q&A、显式绑定与文档评论 SHALL 走同一建立路径 `provisionChatLocked`，只在“工作主会话从哪来”上不同：auto（未绑定入口首个授权 at）由 Pet 新建 W，工作区为该 at 以 `-w` 指定并唯一匹配的工作区，未指定时为 default workspace（见“首次 at 可用 -w 指定工作区”），新建的 W 是普通会话（见“自动工作主会话是普通会话”）；Q&A 以所有者打开的会话为 W；`/bind` 以所有者指定的普通一级会话为 W。显式 W SHALL 在任何外部创建之前解析。

**从零创建**（该 `chatId` 下没有任何行）无论由哪个入口触发——群首次 at、话题首次 at、群 `/bind`、话题 `/bind`、文档评论——SHALL 得到同一结构：W → M → {群行, 触发入口的话题行（若触发入口是话题）}。建立 SHALL 先复用 W 的 active M，没有则新建 M 并按“协作空间由工作主会话与 locus 主会话两个普通成员组成”建立空间，然后在**一次** `commitProvisioning` 中写入全部行，MUST NOT 分两次提交，MUST NOT 为同一次触发创建第二个 W 或 M。每一行 SHALL 为 `state = not-created`、持有预留的 `sessionId`、`accessMode = read-only`；建立 MUST NOT 预先创建子会话。Q&A 只建群行，且该群行带 `defaultQa`。

**并发**：锁顺序 SHALL 为 `group:<chat>` → `endpoint:<key>` → `main:<W>` lease，lease 从 `ensureLocusMain` 一直持有到 durable commit 或失败补偿结束。因此同群的并发建立被群锁串行，后到者看到已存在的群行并走“群已存在”分支；同一 W 的并发建立由 main lease 保证只建一个 M 和一个协作空间。提交前失败 SHALL 只补偿本操作新建的资源；提交后 finalize 失败沿用现有 committed-operation 恢复。

**群已存在且来源相同**时，新话题 SHALL 在群行的 M 下追加一行，MUST NOT 调用 `ensureLocusMain`，MUST NOT 创建任何外部资源，也不产生 provisioning 操作。

**群已存在而显式 W 与群行的 W 不同**时，无论 `/bind` 发在话题里还是群本体：若群行的 W **可证明已归档**，SHALL 先按“改绑到其他会话”（D6，以当前群行做 fence）把整群改绑到显式 W，再按同一 W 处理本入口，回执写明“已改绑到主会话 <W 标签>（原来源会话已归档）”；显式 W 的校验与普通 `/bind` 相同（子会话、locus 主会话、已归档目标均拒绝）。若群行的 W 在用或无法证明已归档，但**群本体的群行为 `stopped`**（所有者 `/unbind` 过）且本次 `/bind` 发在**群本体**（不是话题），SHALL 同样先按“改绑到其他会话”（以当前群行做 fence，不要求原 W 已归档）把整群改绑到显式 W，再按同一 W 重新启用群行（原地重建：新预留 `sessionId`、`not-created`、`accessMode = read-only`、`locusId` 不变、旧子会话历史不继承、`reboundFrom` 为原 W），显式 W 的校验与普通 `/bind` 相同；回执写明“已换绑到主会话 <W 标签>（本入口此前已 /unbind）”并说明旧子会话历史不继承，同群仍在服务的话题入口随整群改用新 W 并按首条消息重新创建子会话（回执写明数量）。该路径 MUST NOT 绕过 resetChat 的“无 current 投递”复查：同群有 current 投递时 SHALL 以 `LOCUS_BUSY` 拒绝，群行保持 `stopped`。其余情形——群行 `active` / `not-created` / `invalid`，或 `/bind` 发在话题里（话题不能带动整群换 W），或目标 W 不可用——SHALL 在加群锁之后、解析 M 之前以 `EXPLICIT_PARENT_CONFLICT` 拒绝，不触碰 Host。回执 SHALL 按“停止入口的回执说明恢复与换绑两条路”写明出路：群本体写明“先在本入口 /unbind，再 /bind 新会话即可换绑”（该出路在本条下成立），话题内写明“话题内不能改绑，要换绑请在群聊（话题之外）操作”，MUST NOT 暗示 `/unbind` 某个话题就能换 W。同一 W 的 `/bind`：入口处于 `stopped` 时重新启用（见“换绑与归档按层处理”），否则幂等返回 reused。

#### Scenario: auto 建立
- **WHEN** 一个从未关联的群收到所有者的首个 at
- **THEN** Pet 新建工作主会话与 locus 主会话，建立协作空间，群行为 `not-created`，随后按首条消息创建子会话并处理该消息

#### Scenario: auto 建立使用 -w 指定的工作区
- **GIVEN** 已注册且目录可用的工作区中恰有一个标题为 `infra-service`
- **WHEN** 一个从未关联的群收到所有者的首个 at：`@bot -w infra-service 排查一下登录超时`
- **THEN** 新建的 W 位于 `infra-service`（cwd 为其路径），而不是 default workspace；其余结构与“auto 建立”相同

#### Scenario: 话题内首次 bind 一次建出群行和话题行
- **GIVEN** 话题群 C 从未建立过任何行；会话 W1 未归档、不是子会话
- **WHEN** 所有者在 C 的话题 T 内发送 `/bind W1`
- **THEN** 恰一次 `commitProvisioning`，写入群行 `C` 与话题行 `(C, T)`，两行都在 W1 的同一个 M 下；`createAutoWorkSession` 调用 0 次；`ensureLocusMain` 调用 1 次；全程只有 1 个 W、1 个 M、1 个协作空间

#### Scenario: 话题首次 at 同样补出群行
- **GIVEN** 话题群 C 从未建立过任何行
- **WHEN** 所有者在话题 T 内首次 at bot
- **THEN** 恰一次 `commitProvisioning`，写入群行 `C` 与话题行 `(C, T)`，同在新建 W 对应的同一个 M 下；`createAutoWorkSession` 调用 1 次

#### Scenario: 群已存在时话题追加不触碰外部
- **GIVEN** 群 C 的群行已存在，M 为 M1
- **WHEN** 所有者在 C 的新话题 T 内 at bot，或发送 `/bind` 同一个 W
- **THEN** 在 M1 下追加话题行 `(C, T)`；`ensureLocusMain`、`createAutoWorkSession` 调用 0 次，没有新的 provisioning 操作

#### Scenario: 绑定到已有工作主会话复用 locus 主会话
- **GIVEN** 工作主会话 W 已有 active locus 主会话 M
- **WHEN** 所有者把另一个群 `/bind` 到 W
- **THEN** 不新建 locus 主会话，新群行的 `locusMainSessionId` 为 M

#### Scenario: 跨 W 的 bind 被拒绝且不触碰 Host
- **GIVEN** 群 C 的群行属于 W1 且为 `active`（或 `not-created`）
- **WHEN** 所有者在 C 的话题内或群本体发送 `/bind W2`（W2 ≠ W1）
- **THEN** 以 `EXPLICIT_PARENT_CONFLICT` 拒绝；`resolveMainParent`、`ensureLocusMain`、`createAutoWorkSession` 调用均为 0 次；持久层无任何写入；群本体的回执含“该群已由 <W1 标签> 跟进”、“先在本入口 /unbind，再 /bind”与管理面「改绑到其他会话」；话题内的回执含“话题内不能改绑”与“群聊”，不含“先在本入口 /unbind”

#### Scenario: 已停止的群本体 /bind 另一个在用的 W 即换绑
- **GIVEN** 群 C 的群行属于在用的 W1，已被 `/unbind`（`stopped`，`accessMode = danger-full-access`，`revision = 3`）；话题行 T1 `active`、T2 `stopped`；W2 是未归档的一级普通会话
- **WHEN** 所有者在 C 的群本体发送 `/bind W2`
- **THEN** `beginProvisioning(kind: 'rebind')` 调用 1 次；群行 `locusMainSessionId` 为 W2 的 M、`workspaceId` 为 W2 的工作区、`reboundFrom = W1`、`state = not-created`、`accessMode = read-only`、新预留 `sessionId`、无 `stoppedAt`、`locusId` 不变；T1 重置为 `not-created`、T2 仍为 `stopped`；W1 的 M 与协作空间不被改动；回执含“已换绑到主会话”“已 /unbind”“不继承”与被重置的话题数

#### Scenario: 已停止的群行但 /bind 发在话题里
- **GIVEN** 群 C 的群行 `stopped`（属于 W1），话题行 T1 `active`
- **WHEN** 所有者在 T1 内发送 `/bind W2`
- **THEN** 以 `EXPLICIT_PARENT_CONFLICT` 拒绝，所有入口行不变，不创建任何 M 或协作空间；回执含“话题内不能改绑”

#### Scenario: 停止的话题不能带动整群换 W
- **GIVEN** 群行 `active`（属于 W1），话题行 T `stopped`
- **WHEN** 所有者在 T 内发送 `/bind W2`
- **THEN** 以 `EXPLICIT_PARENT_CONFLICT` 拒绝，所有入口行不变

#### Scenario: 已停止的群行换绑时整群有 current 投递
- **GIVEN** 群行 `stopped`，同群话题 T1 有 current 投递
- **WHEN** 所有者在群本体发送 `/bind W2`
- **THEN** 以 `LOCUS_BUSY` 拒绝，群行仍为 `stopped`，没有创建 M 或协作空间

#### Scenario: 换绑目标不合格时与普通 bind 同样拒绝
- **GIVEN** 群行 `stopped`
- **WHEN** 所有者在群本体 `/bind` 一个子会话、locus 主会话、不存在或已归档的会话
- **THEN** 与普通 `/bind` 相同的拒绝；群行保持 `stopped`，没有创建任何资源

#### Scenario: 换绑与重新启用之间失败时 fail closed
- **GIVEN** 已停止的群本体 `/bind W2`，整群改绑已提交，随后的重新启用写入失败
- **THEN** 群行停在 W2 的 M 下且为 `stopped`（不服务任何消息）；所有者重发同一 `/bind W2` 即按“同一 W 的 /bind 重新启用”收敛，不再新建 M

#### Scenario: 同一 W 的 bind 幂等
- **GIVEN** 群 C 的群行属于 W1 且处于 `active`
- **WHEN** 所有者发送 `/bind W1`
- **THEN** 返回 reused，不新建任何会话，入口行的 `sessionId` 与 `revision` 不变

#### Scenario: 同群两个话题同时首次 at
- **GIVEN** 话题群 C 从未建立过任何行
- **WHEN** 话题 T1 与 T2 的首次 at 同时到达
- **THEN** 二者被群锁串行：先到者恰一次 `commitProvisioning` 建出群行与自己的话题行，后到者看到群行并在同一 M 下追加话题行（`ensureLocusMain` 与 `createAutoWorkSession` 合计各 1 次）；最终恰有群行 `C`、`(C, T1)`、`(C, T2)` 三行，1 个 W、1 个 M、1 个协作空间，没有孤立话题行

#### Scenario: 话题 bind 与群首次 at 同时到达（bind 先获得群锁）
- **GIVEN** 话题群 C 从未建立过任何行
- **WHEN** 话题内 `/bind W1` 与群本体的首次 at 同时到达，`/bind` 先获得群锁
- **THEN** `/bind` 建出群行（W1 的 M）与话题行；群本体的 at 随后看到已存在的群行，直接使用它，`createAutoWorkSession` 调用 0 次；没有第二个 W 或 M

#### Scenario: 群首次 at 先于话题 bind 到达
- **GIVEN** 话题群 C 从未建立过任何行
- **WHEN** 群本体的首次 at 先获得群锁（建出 auto W0 与 M0），话题内 `/bind W1` 随后到达
- **THEN** `/bind W1`（W1 ≠ W0）以 `EXPLICIT_PARENT_CONFLICT` 拒绝，不触碰 Host；最终只有 W0 → M0 下的群行，没有 W1 的 M，没有孤立话题行

#### Scenario: 同一 W 的 Q&A 与首次 bind 并发
- **GIVEN** 工作主会话 W 尚无 locus 主会话
- **WHEN** 为 W 打开 Q&A 与把另一个群 `/bind` 到 W 同时发生
- **THEN** main lease 保证二者串行：恰新建 1 个 M 和 1 个协作空间，两个群行都在该 M 下；后到者复用 M，`ensureLocusMain` 对外部的创建合计 1 次

#### Scenario: 提交前失败只补偿本操作的资源
- **GIVEN** 从零创建时 `ensureLocusMain` 已成功（新建 M 与协作空间），`commitProvisioning` 提交前失败
- **WHEN** 补偿运行
- **THEN** 持久层没有写入任何群行或话题行；本操作新建的 M 与协作空间被补偿回收；W 若是显式给出的已有会话则不被改动；若 M 是复用的已有 M，则不被归档

#### Scenario: 提交后 finalize 失败走已提交操作恢复
- **GIVEN** `commitProvisioning` 已成功写入群行与话题行，其后的 finalize 步骤失败
- **WHEN** Host 重启或重试恢复
- **THEN** 沿用 committed-operation 恢复完成 finalize；两行保持不变，不重复创建 W、M 或协作空间，没有孤立话题行

#### Scenario: 建立失败不留半成品
- **WHEN** 新建 locus 主会话成功但建立协作空间失败
- **THEN** 本次建立失败并回执；持久层没有写入任何群行或话题行；provisioning 操作按“provisioning 失败超时后不再阻塞”处理，补偿器归档未投入使用的 locus 主会话

### Requirement: 换绑与归档按层处理

不可用状态 SHALL 按层、按下列规则处理；所有写当前行的操作 SHALL 以 `{expectedLocusId, expectedRevision}` 做 CAS。

- 工作主会话（W）被归档时，其全部入口 SHALL 停止服务，MUST NOT 改写行的 `state`；授权 at SHALL 得到有限次回执，说明来源会话已归档，并提示所有者恢复该会话、在本入口 `/bind` 新会话或在管理面改绑；MUST NOT 自动复活或自动换来源。所有者在该入口内的 `/bind`、`/unbind`、`/help` SHALL 照常进入控制面（`/unbind` 停止本入口，作为不依赖管理面的出口）；其它普通 at 仍被拒绝。
- 子会话组合失败 SHALL 只分两类：
  - **A 类**：子会话丢失，或身份无法证明 → 入口行置为 `invalid`，下一条授权 at SHALL **原地重建**：同一行预留新的 `sessionId`、`state = not-created`、`revision + 1`，`locusId` 不变，未注入的 backlog 改指新 `sessionId`（与创建失败轮换同一机制）；不影响同一 M 下的其它入口。
  - **B 类**：其它任何 `composeLocusChild`、访问策略（含 `accessMode` 回读不符、写开关关闭时遇到 `danger-full-access`）或 runtime 能力失败 → 拒绝发布，本次投递以确定性诊断失败结算，**入口行不改写**；首次创建时的失败按“子会话在首条消息到达时创建”轮换 `sessionId`，`accessMode` 与 `state` 不变。
  - M 不可用 MUST NOT 被当作组合失败，按下面的整 W 迁移处理。
- 冷恢复因运行体名额不足失败时 SHALL 保留原 `sessionId`、原 `revision` 与原 Delivery，按“子代激活受运行体名额约束时 fail closed”在名额释放后重试，且不超过该 Delivery 的 deadline；MUST NOT 重建。
- 停止（所有者 `/unbind` 或管理面 `stop`）SHALL 只在入口空闲时受理，有在途投递时以 `LOCUS_BUSY` 拒绝；停止群行 MUST NOT 连带停止话题行。`stopped` 的入口，普通 at MUST NOT 恢复它；所有者在群本体发出的 `-w <工作区名> <工作要求>` 是另一种启用方式（见“首次 at 可用 -w 指定工作区”）；在该入口内对**同一个 W** 重新 `/bind` 时，SHALL 原地重置（新预留 `sessionId`、`not-created`、`accessMode = read-only`、`revision + 1`）并重新启用；群行处于 `stopped` 时，同一 W 的 `/bind` 只重启群行，已有话题行不受影响。`/unbind` 之后，群本体入口也 MAY 被 `/bind` 到**另一个**工作主会话（换绑）：这是所有者对“解除绑定”的显式后续，按“入口建立统一为一条路径”的换绑规则处理（整群改绑到新 W，群行重建，旧子会话历史不继承）；话题行不能换 W，只能对群的 W 重新 `/bind`。
- M 不可用（被归档、删除、preset 核验失败，或不在 DSH Pet 工作区）而 W 未归档时，Host SHALL **整 W 一次迁移**。触发：授权 at 到达，或 backlog 派发器在某条 current 结算后推进时（它只来自此前已被接受的授权 at，不会自发发生），发现所在群的 M 不可用且 W 未归档。backlog 派发器 SHALL 在 **claim 之前**核验 M（归档、缺失、preset 错误、不在 Pet 工作区），MUST NOT 沿旧的 catch-return 路径静默结束；M 不可用且 W 未归档时先走本迁移，成功后重读入口与 backlog 的新 `sessionId`，用新关联 claim 并派发。Host SHALL 持 `main:<W>` lease，取该 W 在 `locus_mains` 中**所有配对**（active 与 retired）的 M，经 `parent-loci` 收齐这些 M 下的全部群一起迁移，MUST NOT 只看触发群的 M：
  - 任何一个群有 **current** 投递（包括已交给 runtime 的 `queued` / `running` / `finishing`）：本次不迁移，消息留在 backlog，MUST NOT 先被 claim 成 current；backlog 本身 MUST NOT 阻止迁移，只有 current 阻止。
  - 否则先 `beginProvisioning(kind: 'migrate')`，**永远新建** M1（没有复用已有 M1 的分支）并建立新协作空间，记入该操作的资源；然后在**一个事务**内：该 W 的 active 配对（若有）记为 `retired`、M1 记为 `active`，并对上述收齐的每个群调用「整群重置原语 resetChat」（`{toM: M1}`，`defaultQa` 标记随群行保留；提交在同一个 repository 写回调内完成）；事务内对每一行按 `expectedRevision` CAS，并复查没有 current 投递。任一不满足则整体回滚，只补偿本次尝试新建的 M1 与协作空间，旧配对保持原状态。
  - 不需要持有其它群的群锁，事务内逐行 CAS 保证一致。
  - 已知代价：某个群有 current 时，同一 W 下其它群的新消息排在 backlog，直到该 current 结算后由派发器推进（M 核验在 claim 之前）；不主动唤醒，也没有 backlog 定时器：backlog 只在下一次派发、入站触发或启动恢复时检查硬上限并过期，不承诺到点必有回执。
- 管理面改绑要求 W 已归档；入口内 `/bind` 的改绑要求 W 已归档，或群本体的群行已被所有者 `/unbind`（`stopped`）。迁移要求 W 未归档，与改绑互斥。所有者停止的入口 MUST NOT 被迁移、归档恢复或普通 at 复活；只有所有者在该入口内的 `/bind`，或所有者在群本体发出的 `-w`，能让它重新服务。

#### Scenario: 工作主会话归档
- **WHEN** 工作主会话 W 被归档后，W 名下某群收到所有者 at
- **THEN** 不投递给子会话，入口行 `state` 不被改写，群内收到“来源会话已归档”回执并提示恢复、`/bind` 或管理面改绑；同一入口的后续 at 在达到次数上限后不再回执

#### Scenario: 来源已归档时入口内改绑与停止
- **GIVEN** 群行的 W1 已归档，机器人显示名含空格（如 `@devbox 小灵通`）
- **WHEN** 所有者在该群发送 `@devbox 小灵通 /bind <W2 前缀>`
- **THEN** 命令被识别（按事件 `mentions` 的完整显示名剥离前导 mention），整群改绑到 W2，回执写明已改绑且原来源会话已归档
- **WHEN** 所有者改为发送 `@devbox 小灵通 /unbind`
- **THEN** 命令进入控制面，入口空闲时被停止，回执说明已停止

#### Scenario: 子会话不可用只换该入口一代
- **GIVEN** locus 主会话 M 下有入口 A、B，二者均为 `active`，A 的子会话丢失（A 类），被判 `invalid`
- **WHEN** A 收到下一条授权 at
- **THEN** A 原地重建：新预留的 `sessionId`、`state = not-created`、`revision` 加 1、`locusId` 不变，并以该消息创建子会话；B 的 `sessionId`、`state`、`revision` 全部不变

#### Scenario: 名额不足的冷恢复保留原代际
- **GIVEN** 入口 A 的子会话 C 已被释放，A 的 `sessionId` 为 C、`revision` 为 r
- **WHEN** 下一条 Delivery D 到达时名额已满导致恢复失败，随后名额释放
- **THEN** 名额满时 D 保持待处理、A 仍为 `sessionId = C`、`revision = r`；释放后恢复的是同一子会话 C 并投递 D，没有新的 `sessionId`

#### Scenario: 组合失败的分类处理
- **GIVEN** 入口 A 为 `active`，向其投递时注入下表中的一种故障（`accessMode` 为 `danger-full-access` 的行同时写开关关闭，属于访问策略失败）
- **WHEN** 冷恢复发布子会话
- **THEN** 结果如下表；B 类的每一行，A 的 `state`、`sessionId`、`accessMode`、`revision` 均不变，`startContinuable` 调用 0 次

| 注入的故障 | 类别 | 结果 |
|---|---|---|
| 子会话已丢失 | A | A 置为 `invalid`；下一条授权 at 原地重建 |
| 子会话身份无法证明 | A | 同上 |
| 回读与 `accessMode` 不符 | B | 拒绝发布，投递以确定性诊断失败结算，行不改写 |
| 写开关关闭且 `accessMode = danger-full-access` | B | 同上，诊断说明写档已全局停用 |
| `composeLocusChild` 证明失败 | B | 同上 |
| runtime 缺少 `tools.restrict` | B | 同上，入口能力不可用 |

#### Scenario: locus 主会话不可用时整体迁移
- **GIVEN** W 未归档，M 下群 G1（群行 GA `active`、话题行 GT `active`、话题行 GC `stopped`，GA 带 `defaultQa`）与群 G2（群行 `active`），两群都没有 current 投递，G2 的话题行有一条 `accepted` 的 backlog Delivery（无 execution、inbox、turn 证据）；M 已被归档
- **WHEN** G1 收到授权 at
- **THEN** `beginProvisioning(kind: 'migrate')` 调用 1 次，新建 M1 与协作空间；一个事务内旧 M 的配对为 `retired`、M1 为 `active`；G1 与 G2 都以 `{toM: M1}` 重置：群行 `locusMainSessionId = M1`，GA、GT 与 G2 的非 `stopped` 行获得新预留 `sessionId`、`not-created`、`revision` 加 1，`locusId` 不变，GC 保持 `stopped`、`accessMode = read-only`、`revision` 加 1；GA 的 `defaultQa` 仍在；G2 的 backlog 改指新 `sessionId`；G1 的授权 at 随后创建子会话

#### Scenario: 任何群有 current 投递时不迁移
- **GIVEN** M 不可用，W 未归档；群 G1 无 current，群 G2 的某行有 current 投递
- **WHEN** G1 收到授权 at
- **THEN** 不迁移：`beginProvisioning`、`ensureLocusMain` 调用均为 0 次，旧配对与全部行不变；该消息留在 backlog；G2 的 current 结算后，backlog 派发器在 claim 之前核验 M 并触发迁移

#### Scenario: 无新 at 时结算推进 backlog，先核验 M 并迁移再派发
- **GIVEN** 群 G1 的话题行有 current A 与 `accepted` 的 backlog B（无 execution、inbox、turn 证据），其它群都没有 current；W 未归档；M 按下表不可用而配对仍为 `active`；期间没有任何新的授权 at
- **WHEN** A 终结，backlog 派发器推进
- **THEN** 调用顺序为：核验 M → `beginProvisioning(kind: 'migrate')` 1 次并新建 M1 → 整 W 事务提交 → 重读 B 的新 `sessionId` → claim B；B 在迁移提交之前从未成为 current；B 经新预留 `sessionId` 恰有一次 `startContinuable` 投递，不使用旧 `sessionId`

| 注入的 M 故障 | 结果 |
|---|---|
| M 已归档 | 同上 |
| M 缺失（已删除） | 同上 |
| M 的 preset 不是 `locus-base` | 同上 |
| M 不在 DSH Pet 工作区 | 同上 |

#### Scenario: 无 active 配对时一次触发迁移所有配对下的群
- **GIVEN** W 未归档，`locus_mains` 中 W 没有 active 配对，只有两个 `retired` 配对 M0 与 M0'；群 G1 的群行在 M0 下，群 G2 的群行在 M0' 下，均无 current 投递
- **WHEN** G1 收到授权 at
- **THEN** 收齐 M0 与 M0' 下的全部群；`beginProvisioning(kind: 'migrate')` 1 次，仅新建一个 M1；同一事务内 M1 为 `active`，G1 与 G2 都以 `{toM: M1}` 重置；之后 W 在 `locus_mains` 中只有 M1 一个 active 配对

#### Scenario: 已交给 runtime 的投递同样阻止迁移
- **GIVEN** M 不可用，W 未归档；群 G2 的某行有 `queued`（或 `running` / `finishing`）的 Delivery
- **WHEN** G1 收到授权 at
- **THEN** 不迁移：`beginProvisioning`、`ensureLocusMain` 调用均为 0 次，全部行不变

#### Scenario: 其它群有 current 时 backlog 保持 backlog
- **GIVEN** 同上，但群 G2 的某行有 current C2
- **WHEN** A 终结，backlog 派发器推进
- **THEN** 不迁移：`beginProvisioning`、`ensureLocusMain` 调用均为 0 次；B 保持 `accepted` backlog，未被 claim 成 current，`sessionId` 不变，也没有静默丢失；C2 结算后，派发器在 claim 之前核验 M、迁移，并经新预留 `sessionId` 投递 B 恰一次

#### Scenario: 静默 backlog 只在触发时检查硬上限
- **GIVEN** 群 G2 的 backlog Delivery D 已超过 `acceptedAt + 24h`，该 locus 没有新的派发、入站触发，Host 也没有重启
- **WHEN** 时间流逝
- **THEN** D 仍为 `accepted`，没有过期回执，也不存在 backlog 定时器；下一次派发、入站触发或启动恢复检查时，D 被过期

#### Scenario: 只有 backlog 不阻止迁移
- **GIVEN** M 不可用，各群都没有 current 投递，但 G2 的话题行有两条 `accepted` 的 backlog Delivery（无 execution、inbox、turn 证据）
- **WHEN** G1 收到授权 at
- **THEN** 迁移成功，G2 的两条 Delivery 改指其行的新 `sessionId`

#### Scenario: 两个触发同时到达只建一个 M1
- **GIVEN** M 不可用，群 G1 与 G2 均无 current 投递
- **WHEN** 两个群的授权 at 同时到达
- **THEN** 并发的触发被 `main:<W>` lease 串行：先到者新建 M1 并迁移全部群；后到者持 lease 后看到所在群的 M 已是可用的 M1，不再迁移；`ensureLocusMain` 对外部的创建合计 1 次，同一 W 任一时刻只有 1 个 active M

#### Scenario: M1 再次不可用时重复同一机制
- **GIVEN** 整 W 已迁到 M1，随后 M1 被归档
- **WHEN** 任一群收到授权 at
- **THEN** 新建 M2，同一事务内 M1 的配对为 `retired`、M2 为 `active`，全部群重置到 M2

#### Scenario: 事务内复查发现 current 则整体回滚
- **GIVEN** 迁移已 `beginProvisioning(kind: 'migrate')` 并新建 M1 与协作空间，提交前某群的一行成为 current
- **WHEN** 事务内复查 current，或某行的 `expectedRevision` CAS 失败
- **THEN** 整个事务回滚：旧配对仍为原状态（未被改为 `retired`），全部群行与各行的 `sessionId`、`state`、`revision` 不变；本次尝试新建的 M1 与协作空间被补偿回收；该消息照常排队

#### Scenario: 忙时拒绝停止
- **GIVEN** 入口有一条未终态的 Delivery
- **WHEN** 所有者执行 `/unbind` 或管理面 `stop`
- **THEN** 以 `LOCUS_BUSY` 拒绝，入口行 `state` 与 `revision` 不变；入口空闲后同样的请求被受理，`state = stopped`

#### Scenario: 停止群行不连带停止话题行
- **GIVEN** 群行 G 与话题行 T 均为 `active`，G 空闲
- **WHEN** 停止 G
- **THEN** G 的 `state = stopped`，T 的 `state`、`sessionId`、`revision` 不变

#### Scenario: 停止的入口重新绑定同一 W
- **GIVEN** 话题行 T 为 `stopped`，群行与其它话题行为 `active`，群的 W 为 W1
- **WHEN** 所有者在 T 内发送 `/bind W1`
- **THEN** 只有 T 重置为 `not-created`（新预留 `sessionId`、`accessMode = read-only`、`revision` 加 1、`locusId` 不变）；群行与其它话题行的 `sessionId`、`state`、`revision` 不变；普通 at 在 T 重新启用之前不使 T 恢复

#### Scenario: 停止的群行 /bind 另一个 W 时整群换绑
- **GIVEN** 群行 G 为 `stopped`（属于在用的 W1），话题行 T1 为 `active`、T2 为 `stopped`，无 current 投递
- **WHEN** 所有者在群本体发送 `/bind W2`（W2 ≠ W1）
- **THEN** G 属于 W2 的 M 且重新启用（`not-created`、`read-only`、新 `sessionId`、`reboundFrom = W1`）；T1 重置为 `not-created`（新 `sessionId`）；T2 保持 `stopped`；W1 的 M 与配对不变

#### Scenario: 停止的群行只重启群行
- **GIVEN** 群行 G 为 `stopped`，话题行 T1 为 `active`、T2 为 `stopped`
- **WHEN** 所有者在群本体发送 `/bind` 同一个 W
- **THEN** 只有 G 重置并重新启用；T1 保持 `active`、T2 保持 `stopped`，二者的 `sessionId` 与 `revision` 不变

### Requirement: 首次 at 可用 -w 指定工作区

IM 单聊、群与话题中，at bot 的消息在去掉开头的 mention 之后，若以 `-w <名>`、`--workspace <名>` 或 `--workspace=<名>` 开头，SHALL 被识别为工作区选择：`<名>` 为一个不含空白的词元，其后的全部文字为工作要求。标题含空白的工作区不能用 `-w` 选择（可改用 `/bind`）；帮助中的 `-w` 用法与找不到时的回执 SHALL 写明这一限制。工作区选择不是独立控制命令，而是附在一条工作消息上；它 SHALL 仅对 allowlist 发送者可用，非 allowlist 发送者带此参数的消息与控制命令一样以 `control-not-allowed` 静默拒绝，MUST NOT 当作普通提问投递。缺少名字或缺少工作要求时 SHALL 回执用法，不建立入口、不投递。

名字 SHALL 与 Host 中已注册、且目录状态可用的工作区**标题**做精确比较（区分大小写，不做前缀、模糊或目录名匹配）。恰好一个匹配时，该工作区即本次 auto 建立 W 的工作区。没有匹配或多于一个匹配时 SHALL 失败关闭：回执说明“找不到名为 <名> 的可用工作区”或“有多个工作区名为 <名>”，提示到 Pet 设置查看工作区；回执 MUST NOT 列出本机其它工作区的名称或路径；MUST NOT 创建任何会话或入口行，MUST NOT 投递该消息，MUST NOT 退回 default workspace。

入口已存在（群行已存在）时，工作区选择 SHALL 与群行的 W 所在工作区（按工作区 id）比较：同一工作区时按普通消息投递；不同工作区时 SHALL 拒绝并回执“该群已由 <W 标签> 跟进，-w 只用于尚未绑定的入口，不能改绑；要换工作区，请先在群聊里 /unbind 该群的入口，再发 -w <工作区名> <工作要求>（在目标工作区新建工作会话），或 /bind 目标工作区里的工作会话（话题内的入口请在群聊里操作）”，MUST NOT 投递、MUST NOT 改动任何入口行；管理面「改绑到其他会话」只在原 W 已归档时可用，MUST NOT 作为该回执的出路。话题首次 at 带工作区选择而群行尚不存在时，补出的群行与话题行同属该工作区下新建的 W。该比较 SHALL 以入口建立或复用**之后**实际得到的群行为准，从而同样覆盖并发：同一新群里另一条消息先建出了其它工作区的群行时，带工作区选择的消息按“不同工作区”拒绝，MUST NOT 投递进先建出的 W。入口的 locus 主会话不可用且整 W 迁移因其它 current 投递而延后时，已证明工作区不同的消息 SHALL 回执工作区冲突；其他带工作区选择的消息 SHALL 回执“入口忙，请稍后重试”，MUST NOT 进入该入口的 backlog（无法在此时证明工作区相同）。名字 SHALL 在任何建立操作开始之前解析一次，解析失败时 MUST NOT 产生 provisioning 操作记录。

投递给子会话的正文 SHALL 是原文去掉工作区选择参数（`-w <名>` 及其后紧跟的一个空白）后的结果，其余部分（开头 mention、换行、缩进与其它空白）保持原样，MUST NOT 含 `-w <名>`。已绑定入口的 `-w` 永远不改绑（所有者 2026-11-27 拍板，不提供“确认后改绑”）。

**已停止的群本体上的 `-w`**（所有者 2026-11-27 拍板）：入口的群本体群行为 `stopped`（所有者 `/unbind` 过；不是来源 W 被归档），allowlist 发送者在**群本体**发出格式正确的工作区选择时，SHALL 等同未绑定入口的 `-w`，以所有者此前的 `/unbind` 作为已放手原 W 的证明，在选定工作区重新启用该入口。准入 SHALL 放行这一种消息（带 `stoppedRestart` 标记，`needsInitialization = false`），其余已停止（retired）情形仍以 `retired-endpoint` 拒绝；放行只是“可以申请”，控制器 SHALL 在群锁内重新核验群行确为 `stopped` 的群本体行，否则按普通路径处理，MUST NOT 据此改动任何行。具体语义：

- **`-w` 的工作区不是停止群行所属 W 的工作区，或原 W 已归档/不存在**：在该工作区按未绑定入口的同一路径新建 W，并在**同一个** `kind = rebind` 的 provisioning 操作内经 `rebindChat`（以群行 `{locusId, revision}` 做 fence，带 `fromStoppedGroup`）把整群改绑到新 W 的 M（新 W 的 M 与协作空间随之建立），再按同一 W 重新启用群行（原地重建：新预留 `sessionId`、`not-created`、`accessMode = read-only`、`locusId` 不变、`reboundFrom` 为原 W、旧子会话历史不继承）；同群仍在服务的话题入口随整群重置（与 `/bind` 换绑相同）。“无 current 投递”SHALL 先于新建 W 检查、并在事务内复查：整群有 current（含话题）时以 `LOCUS_BUSY` 拒绝，MUST NOT 创建任何会话。提交前的任何失败 SHALL 回收本操作新建的 W、M 与协作空间。
- **`-w` 的工作区就是停止群行所属 W 的工作区，且原 W 仍可用**：SHALL 恢复原 W（同 W 重新启用：不新建 W 或 M，`reboundFrom` 不变），与“对同一会话 `/bind` 即恢复”对称；MUST NOT 在同一工作区悄悄再建一个 W 而使原 W 孤立。原 W 无法读取（既不是已归档也不是缺失）时 SHALL 拒绝，MUST NOT 猜测。
- 之后与未绑定入口的 `-w` 一致：去掉 `-w` 的正文是换绑/恢复后的首条投递，MUST NOT 丢失；入口从只读开始。
- 工作区名在任何改动之前解析，找不到或重名时拒绝并回执原因，群行保持 `stopped`。
- **fail closed**：重新启用之前，群行 SHALL 保持 `stopped`，不服务任何消息；换绑已提交而重新启用失败时，群行停在新 W 下且为 `stopped`，同一条 `-w` 再发即落入“恢复该 W”分支收敛，MUST NOT 再建第二个 W。失败回执 SHALL 写明“入口仍处于已停止状态”。
- **仍然拒绝**：发在话题里（话题行 `stopped`，或停止群的新话题）、群行仍在服务（只停止了某个话题）、来源 W 已归档所致的退休（`source-archived`）、非 allowlist 发送者、格式错误的 `-w`。这些情形 SHALL 回执“本次 -w 没有生效”并给出真实出路（见“停止入口的回执说明恢复与换绑两条路”），MUST NOT 静默忽略 `-w`。

文档评论入口不识别工作区选择：以 `-w` 开头的评论 SHALL 当作普通提问，原文（含 `-w <名>`）照常投递，不进入控制面，不回执用法；文档仍按 default workspace 建立。

#### Scenario: 唯一匹配时在指定工作区建立并投递去掉参数的正文
- **GIVEN** 工作区标题 `infra-service` 唯一且目录可用；群 C 没有任何入口行
- **WHEN** allowlist 成员在 C 发送 `@bot -w infra-service 看下登录超时`
- **THEN** 在 `infra-service` 新建 W 并建立入口；子会话收到的正文不含 `-w infra-service`，其余与原文一致

#### Scenario: 多行工作要求保留换行
- **WHEN** 首次 at 为 `@bot -w infra-service 复现步骤：` 后接换行与 `1. 登录` 换行 `2. 等待 30s`
- **THEN** 子会话收到的正文保留这两处换行与编号行，只少了 `-w infra-service `

#### Scenario: 三种写法等价
- **WHEN** 分别发送 `@bot --workspace infra-service 看下` 与 `@bot --workspace=infra-service 看下`
- **THEN** 结果与 `@bot -w infra-service 看下` 相同

#### Scenario: 名字只做精确匹配
- **GIVEN** 存在标题为 `infra-service` 的工作区，不存在标题为 `infra` 或 `Infra-Service` 的工作区
- **WHEN** 首次 at 写 `-w infra` 或 `-w Infra-Service`
- **THEN** 回执找不到该工作区；没有创建会话或入口行，没有投递，没有使用 default workspace

#### Scenario: 重名失败关闭
- **GIVEN** 两个可用工作区的标题都是 `app`
- **WHEN** 首次 at 写 `-w app 修一下`
- **THEN** 回执有多个同名工作区；没有创建任何会话或入口行，没有投递

#### Scenario: 目录不可用的工作区不参与匹配
- **GIVEN** 标题为 `legacy` 的工作区目录已缺失
- **WHEN** 首次 at 写 `-w legacy 看下`
- **THEN** 按找不到处理

#### Scenario: 失败回执不泄露其它工作区
- **WHEN** `-w` 找不到匹配
- **THEN** 回执不含任何其它工作区的标题或路径

#### Scenario: 已存在入口且工作区相同
- **GIVEN** 群 C 的群行属于 W1，W1 位于 `infra-service`
- **WHEN** 所有者在 C 或其话题发送 `@bot -w infra-service 再看看`
- **THEN** 按普通消息投递，正文不含 `-w infra-service`；入口行不变

#### Scenario: 已存在入口且工作区不同
- **GIVEN** 群 C 的群行属于 W1，W1 位于 `infra-service`
- **WHEN** 所有者发送 `@bot -w web-app 再看看`
- **THEN** 回执“该群已由 <W1 标签> 跟进”，含“-w 只用于尚未绑定的入口”与“先在群聊里 /unbind”“再发 -w <工作区名> <工作要求>”“或 /bind”，不含管理面「改绑到其他会话」；没有投递，没有新建会话，入口行不变

#### Scenario: 话题首次 at 带 -w 让整群归属该工作区
- **GIVEN** 话题群 C 从未建立过任何行
- **WHEN** 所有者在话题 T 内发送 `@bot -w infra-service 看下`
- **THEN** 恰一次 `commitProvisioning` 写入群行 `C` 与话题行 `(C, T)`，同属 `infra-service` 下新建的 W；之后 C 中其它话题的首次 at 复用该 W

#### Scenario: 并发首次 at 时 -w 不被静默吞掉
- **GIVEN** 群 C 从未建立过任何行，default workspace 为 `acme`
- **WHEN** `@bot 看下` 与 `@bot -w infra-service 修一下` 同时到达，前者先拿到群锁并在 `acme` 建出 W0
- **THEN** 后者回执“该群已由 <W0 标签> 跟进”，没有投递进 W0，没有新建会话

#### Scenario: 迁移延后时带 -w 的消息不进 backlog
- **GIVEN** 群 C 属于工作区 A 下的 W，W 的 locus 主会话已不可用，W 名下另一个群有 current 投递
- **WHEN** 所有者在 C 发送 `@bot -w B 修一下`
- **THEN** 回执工作区冲突；该消息没有进入 C 的 backlog，之后也不会投递进 A 下的 W

#### Scenario: 名字打错不产生建立记录
- **WHEN** 首次 at 写 `-w infar 看下` 且没有该标题的工作区
- **THEN** 回执找不到；provisioning 操作记录、会话与入口行均未产生

#### Scenario: 格式错误回执用法
- **WHEN** 所有者发送 `@bot -w`
- **THEN** 回执为 `-w <工作区名> <工作要求>` 的用法说明，而不是“控制命令执行失败”

#### Scenario: 标题含空白的工作区
- **GIVEN** 唯一可用工作区标题为 `my app`
- **WHEN** 首次 at 写 `@bot -w my app 看下`
- **THEN** 按名字 `my` 找不到处理；回执说明不支持含空白的标题，可改用 `/bind`

#### Scenario: 文档评论中的 -w 是普通文字
- **WHEN** allowlist 成员在已授权文档评论 `@bot -w infra-service 看下`
- **THEN** 不进入控制面、不回执用法；原文作为普通提问投递，文档入口仍属 default workspace 下的 W

#### Scenario: 非 allowlist 成员
- **WHEN** 非 allowlist 成员在已授权群发送 `@bot -w infra-service 看下`
- **THEN** 以 `control-not-allowed` 静默拒绝，不投递

#### Scenario: 缺少名字或工作要求
- **WHEN** 所有者发送 `@bot -w` 或 `@bot -w infra-service`
- **THEN** 回执用法 `-w <工作区名> <工作要求>`；不建立入口，不投递

#### Scenario: 已停止的群本体 -w 另一个工作区即在该工作区新建 W 并启用
- **GIVEN** 群 C 的群行属于工作区 A 下的 W1，已被 `/unbind`（`stopped`，`accessMode = danger-full-access`）；话题行 T1 `active`、T2 `stopped`；工作区 `infra-service` 唯一且可用，无 current 投递
- **WHEN** allowlist 所有者在群本体发送 `@bot -w infra-service 看下登录超时`
- **THEN** 在 `infra-service` 新建 W2 与它的 M、协作空间；`beginProvisioning(kind: 'rebind')` 调用 1 次；群行属于 W2 的 M、`workspaceId` 为 `infra-service` 的 id、`reboundFrom = W1`、重新启用（`not-created`、`read-only`、新 `sessionId`、`locusId` 不变）；T1 重置为 `not-created`，T2 仍为 `stopped`；W1 的 M 与配对不变；随后 `看下登录超时`（不含 `-w infra-service`）作为首条投递送达子会话；`@bot-w infra-service …` 与 `--workspace=infra-service` 写法等价

#### Scenario: 已停止的群本体 -w 原 W 所在的工作区即恢复原 W
- **GIVEN** 群 C 的群行 `stopped`，属于工作区 A 下仍可用的 W1
- **WHEN** allowlist 所有者在群本体发送 `@bot -w A 接着看`
- **THEN** 恢复 W1：群行回到 W1 的 M 下重新启用（`not-created`、`read-only`、新 `sessionId`），没有新建 W、M 或协作空间，`reboundFrom` 不变；`接着看` 作为首条投递送达

#### Scenario: 原 W 已归档时 -w 同一工作区新建 W
- **GIVEN** 群行 `stopped`，其 W1 位于工作区 A 且已归档
- **WHEN** 所有者在群本体发送 `@bot -w A 重新开始`
- **THEN** 在 A 新建 W2 并换绑（`reboundFrom = W1`）

#### Scenario: 已停止的话题收到 -w
- **GIVEN** 话题行 T 为 `stopped`，或群行 `stopped` 而 T 是从未建立的新话题
- **WHEN** 所有者在 T 内发送 `@bot -w infra-service 看下`
- **THEN** 不投递，不新建任何会话，入口行不变；回执含“本次 -w 没有生效”“话题内不能”与“群聊”

#### Scenario: 群行仍在服务时 -w 另一个工作区
- **GIVEN** 群行 `active`（属于 W1），话题行 T2 `stopped`
- **WHEN** 所有者发送 `@bot -w infra-service 看下`（工作区与 W1 不同）
- **THEN** 回执工作区冲突，不改绑、不新建会话、不投递

#### Scenario: 已停止的群行启用时整群有 current 投递
- **GIVEN** 群行 `stopped`，话题 T1 有 current 投递
- **WHEN** 所有者在群本体 `-w infra-service 看下`
- **THEN** 以 `LOCUS_BUSY` 拒绝，回执含“入口仍处于已停止状态”；没有新建 W/M，群行仍为 `stopped`；该消息没有进入 backlog

#### Scenario: 已停止的群行 -w 的工作区不存在或重名
- **WHEN** 所有者在已停止的群本体发送 `@bot -w nowhere 看下`
- **THEN** 回执找不到该工作区；没有创建会话，没有操作记录，群行仍为 `stopped`

#### Scenario: 换绑提交前失败
- **GIVEN** 已停止的群本体 `-w infra-service`，W2 已建出，随后改绑事务提交前失败
- **THEN** W2、M 与协作空间被回收，群行仍属 W1 且为 `stopped`；所有者重发同一条 `-w` 收敛为恰好一个新 W

#### Scenario: 换绑已提交而重新启用失败
- **GIVEN** 已停止的群本体 `-w infra-service`，整群改绑已提交，随后的重新启用写入失败
- **THEN** 群行属于 W2 的 M 且为 `stopped`，不服务任何消息；所有者重发同一条 `-w` 即恢复 W2，不再新建 W

#### Scenario: 已停止的群本体上普通 at 或格式错误的 -w
- **WHEN** 所有者在已停止的群本体发送普通消息、`@bot -w` 或 `@bot -w infra-service`
- **THEN** 不投递、不改行；回执给出三条出路，格式错误的 `-w` 另含“本次 -w 没有生效”与用法

#### Scenario: 来源已归档的入口 -w 不放行
- **GIVEN** 入口因其 W 被归档而退休
- **WHEN** 所有者发送 `@bot -w infra-service 看下`
- **THEN** 与普通 at 相同：来源已归档的有限次回执，不新建会话

### Requirement: 投递 prompt 的首投前言与逐次档位声明

每个 child 的**完整前言**（入口标识、`locusId`、主/子会话与 workspace、`accessMode` 及
其能力、按需读取说明、"不自动把结论回传主会话"的约束）SHALL 在系统能证明该
child 尚未收到前言时发送；一旦存在**已证明送达**的投递，系统 MUST NOT 再发送完整前言。

"已证明送达" SHALL 优先使用可获得的最强证据：至少包括该 child 的持久 Delivery 行上"内容已进入
其 inbox"的绑定事实；实现 MAY 使用等价的精确对账证据（例如该 child 自身会话日志证明某条 inbox
消息进入过 turn）来避免重复。MUST NOT 把"已接受""已渲染"或运行期计数当作送达证据。

结果不可判定时（例如队列已接受但持久绑定未提交、回执丢失、进程在绑定前终止）系统 SHALL 视为
**未收到**并在下一次真正投递时携带完整前言。该策略**允许在不可判定情形下重发一次完整前言**；
重复发送的代价已由所有者接受（2026-10-12 决策），因此系统 MUST NOT 因该可能性而暂停投递、
阻塞 intake 或要求所有者重建。反之，若持久绑定已提交而仅控制回执丢失，SHALL 按已送达处理，
MUST NOT 重发。

**后续每次**投递 SHALL 只携带必要请求事实（请求、回复关联、本轮回复目标）并指向 caller-bound
`pet_context` 复核持久事实，但 MUST 声明本次投递时生效的 `accessMode` 能力（`read-only`/`danger-full-access`），
MUST NOT 让 child 只能靠猜测或主动查询才知道自己具备什么读取能力。`accessMode` 事实 SHALL 取自持久入口行（必填，无缺省值），渲染层 MUST NOT 忽略记录中的 `danger-full-access`。

`not-created` 入口首次创建子会话时，若该入口所属群的群行带 `reboundFrom`，完整前言 SHALL 追加：「本群此前由另一个会话跟进，那段上下文没有迁移；可以用当前入口的历史读取工具读飞书里的讨论，其它背景请向所有者确认。」（IM 入口指 `pet_locus_chat_history`，文档入口指 `pet_locus_doc_context`。）`reboundFrom` MUST NOT 被清除，改绑后该群每次新建子会话都带这段说明。该说明只说明情况，MUST NOT 提供任何新的读取能力；原地重建 MUST NOT 追加任何说明，`invalidReason` 只描述 `invalid` 状态。

#### Scenario: 首次投递收到完整前言
- **WHEN** 一个新建 child 收到第一条真正进入其 inbox 的 Delivery
- **THEN** 渲染出的是携带 `accessMode` 能力的完整前言，而不是"沿用首次投递"的续投变体

#### Scenario: 渲染成功但未入队不消耗首投
- **WHEN** 某条 Delivery 已持久化并被渲染，但在进入 child inbox 之前失败或结果不确定
- **THEN** 下一条真正投递的 Delivery 仍携带完整前言

#### Scenario: backlog 中已有其它已接受投递
- **WHEN** 该 child 还有其它已接受但未证明入队的 Delivery
- **THEN** 本次仍按"尚未收到前言"处理，不以这些未入队投递作为已送达证据

#### Scenario: 队列已接受但持久绑定失败
- **WHEN** 内容可能已进入 child inbox，但持久绑定未提交（进程在绑定前终止或持久化失败）
- **THEN** 该投递不被计为已送达，下一次真正投递携带完整前言（允许重复一次），且投递不因此暂停

#### Scenario: 绑定已提交但控制回执丢失
- **WHEN** 持久绑定已提交，仅控制回执丢失
- **THEN** 该投递计为已送达，后续投递按最小投递渲染，MUST NOT 重发完整前言

#### Scenario: 第二次投递不重复前言但声明档位
- **WHEN** 该 child 已有被证明送达的投递，本次是后续投递
- **THEN** prompt 不重复完整前言，但仍声明入口行当前 `accessMode` 对应的能力并携带本轮回复目标

#### Scenario: 重启后按送达证据决定
- **WHEN** Host 重启或 child 被冷恢复后收到新 Delivery
- **THEN** 存在送达证据时不重发完整前言；无送达证据时按未收到处理并携带完整前言

#### Scenario: 受既有缺陷影响的 child
- **WHEN** 一个既有 child 的投递有送达证据，但它从未收到过完整前言
- **THEN** 系统不自动重发完整前言，但每次投递仍声明当前档位能力；不提供人工重发完整前言的动作

#### Scenario: 改绑后的首次创建携带来历说明
- **GIVEN** 群行带 `reboundFrom = W0`，群行与话题行均为 `not-created`
- **WHEN** 群行与话题行各自收到第一条授权 at 并创建子会话
- **THEN** 两条首投前言都包含「本群此前由另一个会话跟进，那段上下文没有迁移」，并指向各自入口的历史读取工具；前言没有新增任何工具

#### Scenario: 从零创建的首投前言不含来历说明
- **GIVEN** 入口刚从零创建，群行不带 `reboundFrom`
- **WHEN** 首条授权 at 创建子会话
- **THEN** 首投前言不含任何改绑说明

#### Scenario: 原地重建不追加说明
- **GIVEN** 入口 A 因 `invalid` 被原地重建为 `not-created`，且 A 所在群的群行不带 `reboundFrom`
- **WHEN** A 的下一条授权 at 创建子会话
- **THEN** 首投前言不含任何重建说明或改绑说明

#### Scenario: 改绑说明在后续重建后仍然出现
- **GIVEN** 群行带 `reboundFrom`，其下入口 A 先创建过子会话，随后因 `invalid` 被原地重建
- **WHEN** A 的下一条授权 at 创建新子会话
- **THEN** 首投前言含改绑说明（`reboundFrom` 不清除），不含重建说明

#### Scenario: 文档入口的改绑说明指向文档上下文工具
- **GIVEN** 文档根行带 `reboundFrom`，评论行为 `not-created`
- **WHEN** 评论行创建子会话
- **THEN** 首投前言含改绑说明并指向 `pet_locus_doc_context`，不提及 `pet_locus_chat_history`

## ADDED Requirements

### Requirement: mention 与命令之间可以没有空格

平台把 mention 渲染为 `@<显示名>` 后，用户消息里显示名与其后的命令或 `-w` 之间可以没有空白（`@<显示名>-w assistant 请…`、`@<显示名>/bind abc123`，2026-11-27 真机所见）。控制命令与工作区选择的识别 SHALL 把事件 `mentions` 中的已知显示名整体剥离，其后紧邻任意非空白字符也成立；唯一例外是显示名末字符与紧随字符都是 ASCII 字母、数字或下划线（`@Pet` 不得在 `@Pete` 内匹配），此时该 mention 按“未知 mention 的单个无空白词元”处理。识别成功的工作区选择，投递给子会话的正文 SHALL 在 mention 与工作要求之间保留一个空白：原文已有空白时保持原样，原文没有空白时补一个，MUST NOT 让显示名与工作要求粘连。本条 MUST NOT 放宽“只在开头 mention 之后识别”：正文中间出现的 `-w` 或 `/bind` 仍是普通文字。

#### Scenario: 显示名与 -w 之间没有空格
- **GIVEN** 机器人显示名为 `aaa金雷竹批发韩总`，事件 `mentions` 含该名字
- **WHEN** 所有者发送 `@aaa金雷竹批发韩总-w assistant 请在 miao-dev 上建一个文件`
- **THEN** 识别为工作区选择 `assistant`；投递正文为 `@aaa金雷竹批发韩总 请在 miao-dev 上建一个文件`，不含 `-w assistant`

#### Scenario: 显示名与控制命令之间没有空格
- **WHEN** 所有者发送 `@<显示名>/bind abcdef`、`@<显示名>/unbind` 或 `@<显示名>/help`
- **THEN** 分别识别为 `/bind abcdef`、`/unbind`、`/help`，进入控制面

#### Scenario: 有空格时正文间距保持原样
- **WHEN** 所有者发送 `@<显示名> -w assistant 请建文件`
- **THEN** 投递正文为 `@<显示名> 请建文件`，与之前一致

#### Scenario: ASCII 名字不会在更长的词元里被拆开
- **GIVEN** 已知显示名为 `Pet`
- **WHEN** 所有者发送 `@Pete -w Repo 看下`
- **THEN** `@Pete` 按未知 mention 整体剥离，识别为工作区选择 `Repo`

#### Scenario: 非 allowlist 成员的粘连写法同样被拒
- **WHEN** 非 allowlist 成员发送 `@<显示名>-w assistant 请建文件`
- **THEN** 以 `control-not-allowed` 静默拒绝，不投递，不当作普通提问

### Requirement: 停止入口的回执说明恢复与换绑两条路

`/unbind` 的回执与已停止入口收到普通 at、话题内 `-w` 或格式错误 `-w` 的提示 SHALL 区分群本体与话题，如实说明可行出路，MUST NOT 只提“对原会话重新 /bind”，MUST NOT 静默忽略 `-w`。群本体说明 `-w`、`/bind` 原会话、`/bind` 其它会话三条出路；话题只说同一会话 `/bind`，其余请去群聊，且 MUST NOT 把 `-w` 当作话题内的出路。非 allowlist 发送者不收到任何回执。

#### Scenario: 群本体 /unbind 的回执
- **WHEN** 所有者在群本体 `/unbind` 成功
- **THEN** 回执说明既有会话与历史保留、普通 @ 不会自动恢复，并说明 `-w <工作区名> <工作要求>` 可在该工作区新建工作会话并启用、`/bind` 原来那个会话即恢复、`/bind` 其它工作会话即换绑

#### Scenario: 话题 /unbind 的回执
- **WHEN** 所有者在话题内 `/unbind` 成功
- **THEN** 回执说明同一个会话可重新 `/bind`，并说明话题内不能换绑、要换绑请在群聊操作；不承诺“绑到其它工作会话即换绑”

#### Scenario: 已停止的群本体收到普通 at
- **GIVEN** 群本体入口 `stopped`
- **WHEN** allowlist 所有者 @ 机器人发普通消息
- **THEN** 不投递；回执说明可 `-w <工作区名> <工作要求>` 新建并启用、`/bind` 原会话恢复或 `/bind` 其它工作会话换绑

#### Scenario: 已停止的话题收到 -w 消息
- **GIVEN** 话题入口 `stopped`
- **WHEN** allowlist 所有者在话题内发送 `@bot -w assistant 请建文件`（含 `@bot-w assistant …` 与 `--workspace=assistant` 写法）
- **THEN** 不投递；回执含“本次 -w 没有生效”“话题内不能”与群聊的出路，不把 `-w` 当作话题内的出路

#### Scenario: 已停止的群本体收到格式错误的 -w
- **GIVEN** 群本体入口 `stopped`
- **WHEN** allowlist 所有者发送 `@bot -w` 或 `@bot -w assistant`
- **THEN** 不投递；回执含“本次 -w 没有生效”、用法 `-w <工作区名> <工作要求>` 与三条出路

#### Scenario: 已停止的话题收到普通 at
- **GIVEN** 话题入口 `stopped`
- **WHEN** allowlist 所有者在该话题 @ 机器人
- **THEN** 回执说明话题内只能对原会话 `/bind`，要换绑请在群聊操作

#### Scenario: 非 allowlist 成员无回执
- **WHEN** 非 allowlist 成员在已停止的入口 @ 机器人
- **THEN** 不投递，不回执
