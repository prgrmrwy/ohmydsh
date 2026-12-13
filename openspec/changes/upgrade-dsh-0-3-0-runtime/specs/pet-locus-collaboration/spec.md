## MODIFIED Requirements

### Requirement: Locus 访问模式

每个入口行 SHALL 有且仅有一个必填的 `accessMode`，取值 `read-only` 或 `danger-full-access`，可选 `verifiedAt`、`grantedBy`（`grantedBy` 记录最近一次变更，`verifiedAt` 在下一次组装核验通过时写入）。它同时决定子会话的沙箱与工具面，MUST NOT 再有独立的文件权限档与工具档位，也 MUST NOT 同时保存期望值与生效值：
- `read-only`：沙箱 `read-only`，工具面不含 `bash`、`skill`。
- `danger-full-access`：沙箱 `danger-full-access`，工具面在 `read-only` 之上加 `bash`、`skill`。
- 任何取值 MUST NOT 开放委派工具（见「Locus 业务出站只能经受管 finish」）。

新建、原地重建、改绑或迁移后重置以及 `stopped` 重新启用的入口行，`accessMode` 一律为 `read-only`，MUST NOT 继承旧值；来源工作主会话当前允许写文件也不改变这一点。

飞书侧的变更命令 SHALL 统一为 `/access read|full`（短参 `-a`），只受理 allowlist 的发送者；非 allowlist 发送者按既有控制命令规则拒绝。原 `/scope`、`/tools`、`-s`、`-t` MUST NOT 再改变任何状态，回执 SHALL 提示改用 `/access`。管理面经 `access` 动作变更。

变更 SHALL 只对 `state` 为 `not-created` 或 `active` 的行受理；`stopped` 与 `invalid` 的行 SHALL 以 `INVALID_REQUEST` 拒绝，入口行与 `revision` 不变（这两种行的重新启用或原地重建本来就会把 `accessMode` 重置为 `read-only`）。

变更 SHALL 按下列步骤执行，MUST NOT 写任何持久的操作记录：
1. `acquireAccessChange(locusId)`：作为仓储写队列里的一个短操作，在队列内复查没有任何未终态的 Delivery、且入口不在 `accessChanging` 集合中，然后把 `locusId` 加入集合并返回当时的 `{locusId, revision}`；任一条件不满足则确定性拒绝并说明入口忙。`acceptDelivery`、停止、改绑、迁移与原地重建的提交 SHALL 在各自的队列回调内检查该集合，命中即拒绝（原因：入口正在变更访问模式）。`agent/created` 的发布边界（见「已退役的 locus 子会话不能再运行」第 0 条）同样 SHALL 检查该集合，命中即拒绝本次发布；因此父 M 经 `locus_reply_child` 触发的冷恢复，在 drain→CAS 窗口内不能按旧值发布。MUST NOT 在整个外部操作期间占用写队列。
2. 证明入口 live 空闲：无未终态投递 + turn 边界空闲（沿用现有检查，含 GUI 与 inquiry 的 turn）+ 该子会话 inbox 无待处理输入；任一不满足则以 `LOCUS_BUSY` 拒绝。
3. 子会话常驻时，Pet SHALL 在释放前核实当前父对象与目标实例的精确身份和归属，仅释放该实例，兄弟不受影响；MUST NOT 以 `adapter.dispose` 或停止整棵后代树的接口（如 `drainDescendants`）代替。不得以旧实例的释放结果证明同 ID 的新实例已退出。无法证明当前实例归属或无法单独释放时 SHALL 以 `LOCUS_BUSY` 拒绝。CAS 之前 SHALL 再确认目标 live agent 确实已退出，否则以 `LOCUS_BUSY` 拒绝。释放失败（含 parent 已过期被拒、promise reject）以 `LOCUS_BUSY` 拒绝。
4. 以第 1 步返回的 `{expectedLocusId, expectedRevision}` CAS 写行：`accessMode`、`grantedBy`、`revision + 1`，并清空 `verifiedAt`。
5. 在 `finally` 中把 `locusId` 移出集合。

变更期间 MUST NOT 做 live 应用、回读、回滚，也没有因变更而置为 `invalid` 的分支；任一步失败入口都处于自洽状态：释放失败 → 入口行未改、变更以 `LOCUS_BUSY` 拒绝，但 runtime 可能已释放或部分关闭，回执与诊断 MUST NOT 声称子会话仍在运行；CAS 失败 → 行未变，子会话已释放，下次唤醒按旧行冷恢复。回执 SHALL 一律写明“已更新，下次唤醒时应用并核验；核验失败将拒绝服务”，MUST NOT 回执为已生效；授予时 MUST NOT 当场核验。

核验发生在下一次组装（冷恢复，或首次创建的 `agent/created`）：SHALL 按入口行上的值应用并回读，一致则写入 `verifiedAt`；回读不符属于“组合失败 B 类”（见「换绑与归档按层处理」），拒绝发布，MUST NOT 回退到旧值。首次创建同样按行上的值组装，因为 `not-created` 期间也可以修改。

全局写开关 `LOCUS_WRITE_ENABLED` 关闭时：SHALL 拒绝把 `accessMode` 设为 `danger-full-access`；SHALL 允许改回 `read-only`；已经是 `danger-full-access` 的入口，唤醒组装时 SHALL 拒绝发布（B 类，入口行不改写，诊断说明写档已全局停用）。MUST NOT 静默降级为 `read-only`。

准入：`danger-full-access` 期间，入口 SHALL 只接受 allowlist 成员的 at 作为工作请求；该检查按 `accessMode` 判断，对 `not-created`、`active` 等所有状态生效。非 allowlist 成员的 at SHALL 得到确定性拒绝回执，说明该入口当前为所有者专用；派发前 SHALL 以同一规则复核，不符的 Delivery 以同一原因结算，MUST NOT 投递给 `danger-full-access` 的子会话。改回 `read-only` 后恢复既有的群成员提问规则。

变更 MUST NOT 写权限审计行；`locus_permission_audit` 表声明保留，旧行冻结不动。

#### Scenario: 新建入口默认只读
- **WHEN** 任一方式从零创建入口，或入口被原地重建、改绑或迁移重置、`stopped` 重新启用
- **THEN** 受影响的每一行 `accessMode = read-only`，不继承重建前的 `danger-full-access`

#### Scenario: 来源会话可写时新建入口仍为只读
- **GIVEN** 工作主会话 W 当前允许文件写入
- **WHEN** 以 W 新建入口并创建子会话
- **THEN** 子会话在工作前经回读确认沙箱为 `read-only`，不静默继承 W 的写能力

#### Scenario: 常驻空闲时变更访问模式
- **GIVEN** 子会话常驻，入口没有未终态的 Delivery，live 空闲
- **WHEN** allowlist 发送 `/access full`
- **THEN** 目标 activation 释放调用 1 次、`adapter.dispose` 调用 0 次，目标 live agent 已确认退出；行 CAS 为 `accessMode = danger-full-access`、写入 `grantedBy`、`revision` 加 1、`verifiedAt` 清空；`accessChanging` 不含该 `locusId`；回执为“已更新，下次唤醒时应用并核验；核验失败将拒绝服务”；没有写入任何持久操作记录，也没有回读调用

#### Scenario: 非驻留时只写行
- **GIVEN** 子会话已被释放，`accessMode = read-only`
- **WHEN** allowlist 发送 `/access full`
- **THEN** activation 释放调用 0 次；行 CAS 为新值，回执同上；随后一条 Delivery 唤醒子会话且回读一致时，以 `danger-full-access` 服务并写入 `verifiedAt`

#### Scenario: 释放失败时行不变
- **GIVEN** 子会话常驻且空闲
- **WHEN** 释放失败
- **THEN** 以 `LOCUS_BUSY` 拒绝并给出确定性原因；入口行 `accessMode`、`revision` 不变；`accessChanging` 不含该 `locusId`；回执不声称子会话仍在运行（runtime 可能已释放或部分关闭）

#### Scenario: 释放后 CAS 失败时下次按旧行冷恢复
- **GIVEN** 目标 activation 已释放，随后行的 CAS 因 `revision` 已被推进而失败
- **WHEN** 变更结束，下一条 Delivery 到达
- **THEN** 入口行保持旧值；`accessChanging` 不含该 `locusId`；子会话按旧行的 `accessMode` 冷恢复并核验

#### Scenario: 只释放目标子会话
- **GIVEN** 同一 locus 主会话下兄弟子会话 A、B 均常驻，A 的入口空闲
- **WHEN** 对 A 变更访问模式
- **THEN** A 的 activation 释放调用 1 次；B 仍常驻，B 的入口行、`sessionId` 与投递均未受影响

#### Scenario: 目标不在 resident 时须确认已退出
- **GIVEN** 目标不在 resident 中，Pet 未持有当前 activation
- **WHEN** 对该入口变更访问模式
- **THEN** 目标 live agent 确认不存在时继续 CAS；目标 live agent 仍存在时以 `LOCUS_BUSY` 拒绝，入口行与 `revision` 不变

#### Scenario: 同 ID 子会话已重新恢复
- **GIVEN** Pet 只持有旧 activation，目标 ID 已绑定新的 live 对象
- **WHEN** 对该入口变更访问模式
- **THEN** 以 `LOCUS_BUSY` 拒绝，行和兄弟会话不变，不以旧句柄的释放结果证明新对象已退出

#### Scenario: parent 已过期时拒绝
- **GIVEN** 传入的 parent 已不是目标的 exact live parent
- **WHEN** Pet 在变更访问模式前发现父对象已过期
- **THEN** 以 `LOCUS_BUSY` 拒绝，释放调用 0 次；入口行不变；`accessChanging` 不含该 `locusId`；兄弟子会话不受影响

#### Scenario: drain 抛错但子会话已不存在
- **GIVEN** 目标 activation 的 dispose() 被拒绝，但目标 live agent 实际已消失
- **WHEN** 对该入口变更访问模式
- **THEN** 以 `LOCUS_BUSY` 拒绝；入口行 `accessMode` 与 `revision` 均不推进；回执与诊断不声称子会话仍在运行；不置 `invalid`、不回滚；下一条 Delivery 按旧行冷恢复

#### Scenario: drain 与 CAS 之间父会话回复不能冷恢复发布
- **GIVEN** 目标 activation 已释放，行的 CAS 持久提交被暂停，`accessChanging` 含该 `locusId`
- **WHEN** 父 M 经 `locus_reply_child` 向该入口的 `active` 子会话回复，触发冷恢复
- **THEN** `agent/created` 发布因集合命中被拒绝，不按旧模式发布；CAS 完成并移出集合后再次唤醒，按新 `accessMode` 组装并核验恰一次；兄弟子会话不被释放或阻断

#### Scenario: inbox 有待处理输入时拒绝变更
- **GIVEN** 入口没有未终态的 Delivery，也没有运行中的 turn，但子会话 inbox 有待处理输入
- **WHEN** allowlist 请求变更 `accessMode`
- **THEN** 以 `LOCUS_BUSY` 拒绝，activation 释放调用 0 次，行不变，`accessChanging` 不含该 `locusId`

#### Scenario: live 不空闲时拒绝变更
- **GIVEN** 入口没有未终态的 Delivery，但子会话正在运行一个 GUI turn
- **WHEN** allowlist 请求变更 `accessMode`
- **THEN** turn 边界检查以 `LOCUS_BUSY` 拒绝，activation 释放调用 0 次，行不变，`accessChanging` 不含该 `locusId`

#### Scenario: acquire 与到达的 at 在写队列内竞争（acquire 先）
- **GIVEN** 入口空闲
- **WHEN** `acquireAccessChange` 先在写队列内通过并加入集合，随后同一入口的 at 进入 `acceptDelivery`
- **THEN** `acceptDelivery` 在自己的队列回调内看到集合命中而拒绝（原因：入口正在变更访问模式），投递表无新增；变更结束后同样的 at 被接受

#### Scenario: acquire 与到达的 at 在写队列内竞争（at 先）
- **GIVEN** 入口空闲
- **WHEN** `acceptDelivery` 先在写队列内写入投递，随后 `acquireAccessChange` 进入队列
- **THEN** `acquireAccessChange` 复查发现未终态投递而确定性拒绝，集合不含该 `locusId`，行不变

#### Scenario: 入口忙时拒绝变更
- **GIVEN** 入口有一条未终态的 Delivery
- **WHEN** allowlist 请求变更 `accessMode`
- **THEN** 确定性拒绝并说明入口忙，`accessMode` 与 `revision` 不变

#### Scenario: 变更与停止、改绑、迁移、重建互斥
- **GIVEN** `acquireAccessChange` 已通过（集合含该 `locusId`）
- **WHEN** 同一入口收到停止，或其所在群的改绑、迁移，或原地重建的提交
- **THEN** 它们在各自的队列回调内看到集合命中而拒绝，`agent/created` 的发布边界同样因集合命中而拒绝；反过来，若这些操作先提交使 `revision` 推进，则变更的 CAS 以 `LOCUS_CONFLICT` 失败，`accessMode` 不变

#### Scenario: 写开关关闭时拒绝授予
- **GIVEN** `LOCUS_WRITE_ENABLED` 关闭，入口空闲
- **WHEN** allowlist 发送 `/access full`
- **THEN** 在入口处被拒绝，说明写档已全局停用，不进入变更流程，`accessMode` 不变

#### Scenario: 写开关关闭时迁移得到的完全访问入口可改回只读
- **GIVEN** 迁移得到的入口 `accessMode = danger-full-access`，`LOCUS_WRITE_ENABLED` 关闭，入口空闲
- **WHEN** allowlist 发送 `/access read`
- **THEN** 变更被受理，行 CAS 为 `read-only`；此后写开关仍关闭时，`/access full` 仍被拒绝

#### Scenario: 写开关关闭时既有完全访问入口拒绝服务且行不改写
- **GIVEN** 入口行 `accessMode = danger-full-access`，此后 `LOCUS_WRITE_ENABLED` 被关闭
- **WHEN** 下一条 Delivery 唤醒子会话
- **THEN** 组装拒绝发布，该次投递以说明写档已全局停用的诊断失败结算；入口行不变，仍为 `danger-full-access`；没有任何以 `read-only` 服务该 Delivery 的行为

#### Scenario: 完全访问入口拒绝非 allowlist 成员
- **GIVEN** `not-created` 或 `active` 入口的 `accessMode = danger-full-access`
- **WHEN** 非 allowlist 成员 at bot
- **THEN** 不创建 Delivery，回执说明入口当前为所有者专用；改回 `read-only` 后，同一成员的 at 被正常受理

#### Scenario: 旧命令不再改变状态
- **WHEN** allowlist 发送 `/scope write`、`/tools shell`、`-s write` 或 `-t shell`
- **THEN** `accessMode` 与 `revision` 不变，回执提示改用 `/access read|full`

#### Scenario: 变更不写审计行
- **WHEN** 一次访问模式变更成功
- **THEN** `locus_permission_audit` 的行数不变；入口行的 `grantedBy` 反映本次变更

#### Scenario: stopped 与 invalid 的行不受理访问模式变更
- **GIVEN** 入口行 `state = stopped`（或 `state = invalid`），`accessMode = read-only`，`revision = r`
- **WHEN** allowlist 发送 `/access full`，或管理面提交 `access` 动作
- **THEN** 以 `INVALID_REQUEST` 拒绝；入口行的 `state`、`accessMode`、`revision` 不变（仍为 `r`）；`acquireAccessChange` 与 activation 释放调用均为 0 次，`accessChanging` 不含该 `locusId`

### Requirement: Locus 三层实体

系统 SHALL 以三层表达一段协作：用户的**工作主会话**（W，普通一级会话，承担工作归属）←dsh-collab→ Pet 创建的一级 **locus 主会话**（M，与 W 1:1）→ 每个入口一个 **locus 子会话**（父为 M）。`loci` SHALL 一个入口一行，主键为入口身份 `endpointKey(chatId, threadId?)`；入口寻址（`chatId`/`threadId`、文档入口前缀规则）与本变更前相同。

- **群行**（没有 `threadId`）独占 `locusMainSessionId`（M）、`workspaceId`（W 的项目工作区，即项目读取的允许根，不得以 Pet 运行目录替代）以及可选的 `reboundFrom`（改绑前已归档的 W）。
- **话题行**不存这三个字段，需要时按 `chatId` 去群行读取。
- 有话题行就 SHALL 有同 `chatId` 的群行；该约束在单行 schema 之外，由集合校验 `validateLocusSetForStorage` 和每个写入口检查。同一个群（或文档）的全部行因此必在同一个 M 下，且“同群跨 M”的数据在结构上写不出来，不依赖额外校验。

W 与 M 的关系 SHALL 记录在 `locus_mains`（`{workSessionId, locusMainSessionId, generation, status, spaceId}`），同一 W 任一时刻至多一个 active 的 M；`locus_mains.generation` 在 W 换 M 时递增。W SHALL 留在来源 workspace；M 及其官方子会话 SHALL 建在专用 `DSH Pet` workspace。`locus_mains.workspaceId` 记录 M 的工作区。位于来源工作区（不在 DSH Pet 工作区）的 M 视为不可用，SHALL 在下一条授权消息到来且其下各群都没有 current 投递时，走“换绑与归档按层处理”中的整 W 迁移，不改写旧会话 header、不搬移或删除历史。M SHALL 由 Host 设审批 `never`、沙箱 `read-only`，并以 deny 式 `tools.restrict` 挡掉 `bash`、`write`、`edit` 与委派类工具，保留 Host 层的 `collab_*` 工具；Pet 只对自己创建的 M 向 dsh-collab 声明 `owns`。

#### Scenario: 同一工作主会话服务多个入口
- **WHEN** 同一工作主会话分别关联开发群与该群的一个话题
- **THEN** 两个入口的子会话都以同一个 M 为父；群行持有 `locusMainSessionId`，话题行不含该字段，按 `chatId` 解析得到同一个 M；`locus_mains` 中该工作主会话只有一条 active 记录

#### Scenario: 群行独占 M 与工作区
- **GIVEN** 群 G 有群行与一条话题行
- **WHEN** 读取两行的持久形状
- **THEN** 群行含 `locusMainSessionId` 与 `workspaceId`；话题行不含 `locusMainSessionId`、`workspaceId`、`reboundFrom`；把群行的 `locusMainSessionId` 改为 M2 后，话题行解析出的 M 同为 M2

#### Scenario: 话题行没有群行时集合校验失败
- **GIVEN** 待写入的集合含 `chatId = C` 的话题行，而没有 `chatId = C` 的群行
- **WHEN** 任一写入口提交，或 Host 启动加载持久层
- **THEN** `validateLocusSetForStorage` 拒绝，写入不生效或 Pet 保持未就绪，诊断包含该话题行的 key

#### Scenario: locus 主会话归 DSH Pet，入口仍关联干活项目
- **WHEN** 为 nexus 等来源工作区的工作主会话建立或替换 locus 主会话
- **THEN** 工作主会话留在来源工作区，locus 主会话运行且归属 DSH Pet，标题为 `[locus] <工作主会话名>`（无标题时用工作会话短码），群行 `workspaceId` 仍为来源项目；旧工作区中的 locus 主会话经既有空闲迁移协议替换，历史保留

#### Scenario: locus 主会话工具面锁死
- **WHEN** 读取 locus 主会话的已发布工具面与会话设置
- **THEN** 不含 `bash`、`write`、`edit`、`apply_patch` 与任何全局委派工具（运行体默认开启 `apply_patch` 时亦然），含 `collab_*`；审批为 `never`，沙箱为 `read-only`

#### Scenario: 插件挂入自有作用域的委派工具在执行时被拒
- **GIVEN** 官方 Agent Team 把 `spawn_teammate`、`team_task_*` 等工具注册进每个普通根会话的自有作用域（`tools.restrict` 无法隐藏自有作用域注册）
- **WHEN** locus 主会话调用其中任一工具
- **THEN** Host 在该 agent 作用域上的执行守卫拒绝，工具体不执行；可见但未受该守卫覆盖的禁用工具仍视为泄漏并拒绝发布

#### Scenario: 工作主会话不得是子会话
- **WHEN** 所有者以一个 subagent 会话为目标执行 `/bind`
- **THEN** 绑定被拒绝，不建立 locus 主会话
