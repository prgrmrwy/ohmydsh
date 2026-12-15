## MODIFIED Requirements

### Requirement: 调用身份来自实际执行会话

协作工具 SHALL 从宿主工具执行上下文推导调用会话，并按"工具调用者可解析为托管成员"得到唯一的调用者地址：普通一级会话的地址是 channel `dsh-session` 加完整 session ID；托管调用者的地址是接入方 channel 加接入方给出的地址。agent principal 由该地址构造。参数 MUST NOT 接受 actor、principal、providerId 或调用者 sessionId。调用会话 MUST 是当前 Host 中真实执行且通过对应准入校验的普通一级会话或托管子会话。已归档、位于 `denySessionIds` 中、来源为 `side` 或未通过相应身份校验的会话 MUST 以 `COLLAB_CALLER_UNAVAILABLE` 拒绝且不读写协作数据。准入模式 `admission` 取值 SHALL 仅为 `invite`（默认）或 `allowlist`：`invite` 下通过上述校验即可调用，空间读写由内核成员授权决定；`allowlist` 额外要求普通会话调用者在 `allowedSessionIds` 中，名单不约束托管调用者。两个 ID 列表只能由宿主配置提供，agent 工具不能修改；修改后须经 `dsh build` 与 `dsh restart` 才生效。插件启动时 MUST 拒绝以下配置并不注册服务：`admission` 不是上述两个值之一；任一列表含空串、首尾空白或重复项；同一 ID 同时出现在两个列表。工具不会授予额外文件权限，也不会改变 preset、cwd 或会话派生关系。

#### Scenario: 跨 workspace 调用仍归属实际会话
- **GIVEN** workspace A/B 的已有普通会话 A/B
- **WHEN** B 调用协作写工具
- **THEN** 事件 actor 对应 B 的成员绑定，不可能归属于 A；B 的 cwd、preset 与父子关系不变

#### Scenario: 参数伪造身份被拒绝
- **WHEN** 工具参数包含 actor、principal 或调用者 sessionId 等未声明字段
- **THEN** 返回 `COLLAB_BAD_ARGUMENTS`，内核未收到命令，日志字节不变

#### Scenario: 无调用会话不能访问
- **WHEN** 从缺少执行 agent 的上下文调用协作读取或写入
- **THEN** 返回 `COLLAB_CALLER_UNAVAILABLE`，不返回空间存在性或数据

#### Scenario: 邀请模式下未配置名单的普通会话可建空间
- **GIVEN** `admission: invite`，`allowedSessionIds` 为空，A 是普通一级会话
- **WHEN** A 创建空间
- **THEN** 创建成功且 A 为 Leader；没有配置文件写入或 Host 重启

#### Scenario: 排除名单与派生会话不可调用
- **GIVEN** 会话 P 在 `denySessionIds` 中，会话 S 是没有被任何接入方解析的 subagent
- **WHEN** P 或 S 调用任一协作工具
- **THEN** 返回 `COLLAB_CALLER_UNAVAILABLE`，日志字节不变

#### Scenario: 名单模式下托管调用者不需要列入名单
- **GIVEN** `admission: allowlist`；子会话 L 不在 `allowedSessionIds` 中，但满足托管调用者准入条件，且被 `pet-locus` 接入方解析为托管成员 `locus-a` 的地址
- **WHEN** L 调用 `collab_read` 读取 `locus-a` 所在空间
- **THEN** 读取成功

#### Scenario: 兼容模式保持首版行为
- **GIVEN** `admission: allowlist`，C 是不在名单中的普通会话
- **WHEN** C 调用协作工具，或 Leader 邀请 C
- **THEN** C 的调用返回 `COLLAB_CALLER_UNAVAILABLE`；邀请返回地址未认领，成员与投递意图不新增

#### Scenario: 非法配置拒绝启动
- **WHEN** 配置为 `admission: open`，或同一 ID 同时在 `allowedSessionIds` 与 `denySessionIds`
- **THEN** 每种情况插件都拒绝启动并报告 `COLLAB_BAD_CONFIG`，不注册任何协作工具，不创建 dataDir

#### Scenario: 普通分叉仍可协作
- **WHEN** 一个符合现有普通准入条件的独立分叉含有父会话引用
- **THEN** 以分叉自身的会话 ID 调用，不继承父会话的成员身份

### Requirement: 发现与绑定只使用精确普通会话身份

邀请 SHALL 使用完整 session ID，MUST NOT 按前缀、标题或路径猜测目标。provider SHALL 只认领满足"当前准入条件"的 agent 地址：宿主能验证存在、属于普通一级会话、未归档、不在 `denySessionIds`，且在 `allowlist` 模式下位于 `allowedSessionIds`。human、不可核验目标、来源为 `side` 或 `subagent` 的会话，以及 `delegationDepth` 非零的会话 MUST 不被认领。普通分叉含有 `parentSession` 引用时，仍按自身身份应用普通准入条件。实时对象可用且 Host 提供 subagent 树根查询时，MUST 确认普通会话的树根是该对象本身，查询失败时 MUST 不认领。被 Leader 邀请并认领成功即该会话进入该空间的授权，授权记录是台账中的 `member/invited` 提交，不需要宿主配置变更或重启；`memberTrust: true` 时插件随即按"成员信任下邀请即加入"代为加入，`memberTrust: false` 时由被邀请者自己 join。插件 MUST NOT 机械限制邀请数量，邀请规模由发起邀请的人控制。冷目标核验 SHALL 只读取会话 header 元数据：可以使用宿主的会话元数据列表并按完整 ID 精确筛选，但 MUST NOT 读取日志正文、恢复 agent 或把列表中其它会话的 ID、cwd 返回给任何工具调用；核验失败（列表不可用、无匹配、header 不可读）时 MUST 不认领。插件 MUST NOT 提供列出 Host 全部会话的工具输出。

#### Scenario: 邀请即授权且无需重启
- **GIVEN** `admission: invite`，B 是未出现在任何配置中的普通冷会话
- **WHEN** Leader A 用 B 的完整 ID 邀请 B
- **THEN** 邀请被认领并唤醒 B；`memberTrust: true` 时 B 已是 active 成员，`memberTrust: false` 时 B join 后可读写该空间；全程无配置写入与 Host 重启

#### Scenario: 未加入不等于可读
- **GIVEN** `memberTrust: false`，或代为加入返回 `autoJoined: false`
- **WHEN** 仍为 invited 的 B 用 `collab_read` 读取该空间
- **THEN** 返回 `COLLAB_MEMBER_INACTIVE`，不含空间内容；provider 不替 B 自动 join 或 ack

#### Scenario: 短前缀不能邀请
- **GIVEN** 两个会话 ID 有相同前缀
- **WHEN** Leader 用短前缀邀请
- **THEN** 返回地址未认领，成员和投递意图均不新增

#### Scenario: 不认领人或受管子代理
- **WHEN** 分别尝试认领 human 地址、不存在 ID、`denySessionIds` 中的 ID、官方标记受管 subagent 的 ID
- **THEN** 每次 provider 都返回不认领，不创建会话、不调用 followup、不绕过宿主所有权错误

#### Scenario: 名单外会话不可访问
- **GIVEN** `admission: allowlist`，C 是同 Host 的有效普通会话但不在 `allowedSessionIds`
- **WHEN** C 调用协作工具，或 Leader 邀请 C
- **THEN** C 的调用返回 `COLLAB_CALLER_UNAVAILABLE` 且不泄露台账；邀请返回地址未认领且不尝试代为加入；agent 不能通过工具修改名单

#### Scenario: 冷会话被发现但不激活
- **GIVEN** 种子名单含一个已持久化、当前未加载的普通会话 D
- **WHEN** 调用 `collab_status`
- **THEN** `contacts` 含 D 的完整 ID 与 cwd；不加载 agent、不入队消息、不读取日志正文

#### Scenario: 冷核验只读元数据
- **GIVEN** 测试替身使会话正文读取、agent 恢复与全量 observation 接口一经调用即失败
- **WHEN** Leader 邀请一个冷普通会话
- **THEN** 认领成功，且上述接口调用次数为 0；工具返回值中不含目标以外会话的 ID 或 cwd

#### Scenario: 元数据列表不可用时不认领
- **GIVEN** 会话元数据列表抛错
- **WHEN** Leader 邀请冷会话 B
- **THEN** 返回地址未认领，成员与投递意图不新增

#### Scenario: 冷邀请不认领侧会话
- **GIVEN** 侧会话 B 已持久化、当前未加载，位于允许名单内且 `delegationDepth` 为零
- **WHEN** Leader 以 B 的完整 ID 邀请 B
- **THEN** 返回 `COLLAB_ADDRESS_UNCLAIMED`，不加载 B，不新增成员或投递意图

### Requirement: 工具调用者可解析为托管成员

接入方 adapter SHALL 提供同步方法 `resolveCaller(agent)`。该方法 MUST 基于接入方已经异步核验的绑定内存投影，只在该 agent 是接入方当前绑定的成员会话时返回声明。无绑定或抛错时视为 `undefined`。用于授权的声明 SHALL 为 `{address, parentSessionId, stamp?}`，其中 `address` 与 `parentSessionId` 为非空字符串，`parentSessionId` MUST 来自已核验的绑定并表示该成员会话的直接父会话 ID。`stamp` 是接入方从执行会话派生的戳（见“托管调用者的戳、可见投影、写目标授权与 cmdId 命名空间”），多个 agent 可以解析到同一地址而戳不同。有效的旧字符串地址以及缺少有效 `parentSessionId` 的对象声明 SHALL 仅用于检测冲突，MUST NOT 授权托管调用者。地址或戳无效的声明视为 `undefined`。

协作工具及以实际执行会话为调用者的句柄调用 SHALL 先核验执行 agent 存在、是 Host 当前登记的同一个对象、`agent.id === agent.session.id`、未归档、不在 `denySessionIds` 中，且会话来源不是 `side`。通过后才询问当前全部接入方并按以下条件分流。

1. 会话满足“发现与绑定只使用精确普通会话身份”的普通会话准入条件且没有任何接入方声明时，调用者为 `{channel:'dsh-session', address:<session ID>}`。
2. 托管调用者 MUST 有 Host 官方委派来源（`origin = 'subagent'`），且恰有一个接入方声明。会话 header 的直接父 `parentSession` MUST 与该声明的 `parentSessionId` 相等。Host MUST 当前登记该父会话的 live agent，其 agent ID 与 session ID 均等于直接父 ID，且父对象与执行对象不同。Host 的 `rootOf` MUST 能查到执行对象的树根，树根 MUST 是 Host 当前登记的同一个 live 对象、与执行对象不同，并且父对象的 `rootOf` MUST 得到同一个树根对象。通过后调用者为 `{channel:<该 channel>, address:<地址>}`。`allowlist` 模式不约束托管调用者，其空间权限由 Leader 对接入方的授权和成员绑定共同决定。
3. 普通会话被任一接入方声明、多个接入方声明同一会话（含仅供冲突检测的声明），或托管身份所需的声明、来源、绑定或 Host 查询证据缺失、冲突或查询失败时，MUST 以 `COLLAB_CALLER_UNAVAILABLE` 拒绝。托管身份校验失败时 MUST NOT 回退为普通会话。

解析结果 SHALL 每次调用重新计算，MUST NOT 缓存。

每次工具调用与以实际执行会话为调用者的句柄调用，插件 SHALL 在入口创建调用级守卫，并随命令或读取交给内核（见内核“调用级守卫在提交与读取边界重验”）。守卫捕获执行 agent 对象、解析出的 `{channel, address}`，以及托管调用者所属句柄的接入代际（每次 `attach` 递增）、精确的直接父与树根对象和可选戳。守卫 SHALL 在最终边界同步重验以下条件。

- 执行 agent 对象仍是 Host 当前对象，`agent.id === agent.session.id`，且仍未归档、不在 `denySessionIds` 中、来源不是 `side`；
- 普通会话仍满足准入与身份检查，且没有任何接入方声明；
- 托管调用者仍满足来源、唯一声明、直接父绑定及树归属检查，且 channel、地址、接入代际、直接父对象、树根对象与戳的规范 JSON 均与入口一致。

任一条件不满足时守卫返回假，已在途的调用 MUST 失败，即使台账尚未退役该成员。接入方解除绑定、同 ID 的执行 agent、直接父或树根对象被替换、会话被归档，以及句柄 dispose 后重新 attach，均会使旧调用失效。

- 内核的 `COLLAB_CALLER_STALE` SHALL 映射为 `COLLAB_CALLER_UNAVAILABLE`。句柄本身已失效时仍按句柄规则返回 `COLLAB_CHANNEL_DETACHED`。`COLLAB_BINDING_CHANGED` 原样返回，表示可用原 cmdId 重试。
- `collab_status` 只经 host-index 读取，所以 SHALL 在最后一个 await 之后、返回之前自行调用同一守卫，返回假时输出 `COLLAB_CALLER_UNAVAILABLE`。

#### Scenario: 受管子会话以托管成员身份写入
- **GIVEN** 子会话 L（subagent，delegationDepth 1）满足托管调用者准入条件，且 `pet-locus` 接入方声明的地址为 `loc:1`；`loc:1` 是空间 S 的托管成员 `locus-a`
- **WHEN** L 调用 `collab_send_message` 给 `aily`
- **THEN** 提交的 actor 为 `locus-a`

#### Scenario: 解除绑定后立即失去身份
- **GIVEN** 承上，接入方随后对 L 的 `resolveCaller` 返回 `undefined`，台账中 `locus-a` 仍为 active
- **WHEN** L 调用 `collab_read`
- **THEN** 返回 `COLLAB_CALLER_UNAVAILABLE`，不返回空间内容

#### Scenario: 在途调用在失效后不能完成
- **GIVEN** L（agent 对象 A）已通过入口，被解析为 `locus-a`（`loc:1`）；它的 `collab_send_message` 与另一次 `collab_read` 都停在内核的 presence 采样
- **WHEN** 分别在独立运行中，于采样挂起期间：
  1. 接入方让 `resolveCaller(A)` 返回 `undefined`；
  2. Host 把该会话的当前 agent 对象换成 A′，接入方对 A′ 仍返回相同的地址和直接父 ID；
  3. 归档该会话；
  4. 句柄 dispose 后，同 channel 重新 attach，新 adapter 对 A 仍返回相同的地址和直接父 ID；
  5. Host 替换同 ID 的直接父或树根对象，新对象仍满足入口的父和树根校验；
  6. 执行会话失去 `subagent` 来源，或执行对象的树根与直接父的树根不再一致。
  每次之后释放采样
- **THEN** 每次运行中，发送都返回 `{"error":{"code":"COLLAB_CALLER_UNAVAILABLE"}}`，日志字节不变、无投递；读取返回同一错误、不含空间数据。第 2、4 种情况下，随后由 A′ 或新句柄发起的新调用成功

#### Scenario: 状态入口在返回前重验
- **GIVEN** L 的 `collab_status` 停在 host-index 读取
- **WHEN** 期间句柄 dispose 后重新 attach
- **THEN** 返回 `{"error":{"code":"COLLAB_CALLER_UNAVAILABLE"}}`，不含空间列表

#### Scenario: 普通会话不能被接入方冒认
- **GIVEN** 普通一级会话 A，接入方的 `resolveCaller` 对 A 返回 `loc:9`
- **WHEN** A 调用任一协作工具
- **THEN** 返回 `COLLAB_CALLER_UNAVAILABLE`

#### Scenario: 排除名单与归档对托管调用者同样生效
- **GIVEN** 子会话 L 能被接入方解析，但已被归档或位于 `denySessionIds`
- **WHEN** L 调用协作工具
- **THEN** 返回 `COLLAB_CALLER_UNAVAILABLE`，`resolveCaller` 调用次数为 0

#### Scenario: 未被认领的子会话仍被拒绝
- **GIVEN** 有接入方，但它对子会话 M 返回 `undefined`
- **WHEN** M 调用协作工具
- **THEN** 返回 `COLLAB_CALLER_UNAVAILABLE`，日志字节不变

#### Scenario: 托管调用者的状态入口
- **GIVEN** `locus-a`（地址 `loc:1`）是空间 S 的 active 托管成员，有一条发给它的需回复消息；种子名单含会话 D
- **WHEN** L 调用 `collab_status`
- **THEN** S 出现在 `spaces` 中，`self` 为 `locus-a`；`pending.replies` 含该消息

#### Scenario: 实时及在途侧会话不能成为调用者
- **GIVEN** 一个在允许名单内、深度为零的侧会话，即使询问接入方也只有一个接入方会声明它；另有一个已通过入口、等待最后一次读写检查的调用，其执行会话此时的 `origin` 变为 `side`
- **WHEN** 侧会话调用协作工具或经已接入的句柄调用 `command` 或 `read`，或释放等待最终检查的调用
- **THEN** 返回 `COLLAB_CALLER_UNAVAILABLE`，不返回空间内容、不提交、不投递，且在识别 `side` 后不询问接入方

#### Scenario: 托管子会话的父关系与绑定不符
- **GIVEN** 只有一个接入方声明该执行会话
- **WHEN** 会话缺少官方委派来源、声明的直接父 ID 与 header 不匹配（包括同根的其它会话）、绑定父不在 Host 当前登记中，或 Host 无法证实绑定父与执行对象属于同一树根
- **THEN** 协作工具和仍有效句柄的读写返回 `COLLAB_CALLER_UNAVAILABLE`，不回退到普通成员身份，不返回空间内容、不提交、不投递

#### Scenario: 旧声明只参与冲突检测
- **GIVEN** 接入方声明的是官方受托子会话 L，返回非空字符串地址或 `{address, stamp?}`；另一接入方可以为 L 提供完整有效的绑定声明
- **WHEN** 分别在只有旧声明以及旧声明与有效绑定声明同时存在的情况下调用协作工具或有效句柄的读写
- **THEN** 两种情况均返回 `COLLAB_CALLER_UNAVAILABLE`，不返回空间内容、不提交、不投递

### Requirement: 托管调用者的戳、可见投影、写目标授权与 cmdId 命名空间

接入方 `resolveCaller` 返回的 `stamp` SHALL 是规范 JSON 不超过 1024 字节的普通对象；不满足时该解析结果视为 `undefined`。戳在入口随地址一起捕获，调用级守卫 SHALL 要求地址与戳的规范 JSON 都不变。接入方 adapter MAY 提供同步方法 `visible(stamp, subject, lookup): boolean`，`subject` 为 `{kind:'item', item}`、`{kind:'message', message}` 或 `{kind:'statusText', name}`；`lookup.recordAt(seq)` SHALL 由插件从本次读取或写入检查所用的完整重放状态同步提供，返回该 seq 处创建的条目或发送的消息（形如 `{kind:'item', item}` 或 `{kind:'message', message}`），不存在时为 `undefined`；抛错视为不可见。以下规则只对"带戳的托管调用者"生效；普通调用者与无戳托管调用者不受影响。

**写入盖戳**：`collab_create_item` 与 `collab_send_message` SHALL 把戳作为 `ext` 交给内核；工具仍 MUST NOT 接受模型传入的 `ext`。

**cmdId 命名空间**：插件 SHALL 把每个写命令的 cmdId 改写为 `<sha256(规范 JSON(stamp)) 的前 16 位十六进制>:<原 cmdId>` 后交给内核。模型 MUST NOT 能指定或看到该前缀。

**写目标授权**：接入方提供 `visible` 时，带戳调用者只能改自己的记录：`collab_revise_item`、`collab_ack_item`、`collab_advance_request` 的目标条目 `ext` MUST 等于调用者的戳（普通成员写的条目对带戳调用者只读，即使其 `requiredAcks` 或 `assignee` 含该托管成员名）；`collab_create_item`、`collab_send_message` 的 `ref` 所指记录 MUST 是带相同戳的记录，或作者为普通成员、`to` 为该托管成员名、且接入方 `visible` 判定为可见的消息；MUST NOT 允许 ref 普通成员写的条目。不满足时条目类以 `COLLAB_ITEM_NOT_FOUND`、ref 以 `COLLAB_BAD_REF` 拒绝，不调用内核，MUST NOT 泄露 revision 或存在性。该检查 SHALL 在入口执行并随调用级守卫在提交前重验；收据重放路径同样经过该检查。`collab_send_message` 的 `to` 对带戳调用者 SHALL 只允许接入方声明的收件人集合（本变更中 Pet 声明为 `['main']`）；其它取值以 `COLLAB_BAD_RECIPIENT` 拒绝，不调用内核。

**读取为可见投影**：接入方提供 `visible` 时，插件 SHALL 先用完整日志重放内核状态，再对返回值投影，MUST NOT 以删除提交记录的方式过滤。投影 SHALL 挡住正常读取中兄弟的正文与状态；MUST NOT 被表述为防止有意配合的托管调用者借存在性、计数或错误码传递信息。
- `collab_read overview`：按白名单输出，SHALL 恰含 `spaceId`、`serviceId`、`status`、`leader`、`convention`、`purpose`、`lastSeq`、`members`、`items`、`messages`、`deliveries`、`pendingDeliveries`、`inFlightDeliveries`、`presence`，MUST NOT 含 `itemSeq`、`topicOf`、`topicWakes` 或任何其它派生索引；`members[*]` 只输出 `name`、`kind`、`status`、`binding.channel`、`managedBy`、`statusText`，MUST NOT 含 `wakeCount`、`joinSeq` 或地址；`statusText` 对不可见者置为空字符串；`items`、`messages` 只保留可见主体；三个投递列表只保留唤醒源可见的；`lastSeq` 原样。
- `collab_read since`：每条提交记录保留 `seq` 与 `at`，`events` 经过滤：业务事件按主体可见性保留，`dispatch/*` 只在其唤醒源可见时保留，`member/statusText` 只在可见时保留，其余结构事件保留；过滤后 `events` 为空的记录仍输出且 `events` 为 `[]`；不输出 `receipt`。
- `collab_status`：`pending.*` 与 `next` 按投影后的条目与消息推导，且 SHALL 只列出带戳调用者按写目标授权能执行的动作：普通成员写的条目即使 `requiredAcks` 或 `assignee` 含该托管成员名，也 MUST NOT 产生 `ack` 或 `advance_request` 项。
- `convention` 读取不投影。

#### Scenario: 托管调用者写入带戳且 cmdId 带命名空间
- **GIVEN** L 满足托管调用者准入条件，接入方声明为 `{address:'pet:s1', parentSessionId:'P', stamp:{pet:{locusId:'a'}}}`
- **WHEN** L 以 `cmdId:'c-1'` 调用 `collab_create_item` 创建 request `todo-1`
- **THEN** `item/created` 的 `ext` 为 `{pet:{locusId:'a'}}`；收据的 cmdId 以 `sha256` 前缀开头并以 `:c-1` 结尾；L 的调用参数中不含 `ext`

#### Scenario: 不同戳的同名 cmdId 互不干扰
- **GIVEN** A（戳 a）与 B（戳 b）都解析到地址 `pet:s1`
- **WHEN** A 以 `cmdId:'s-1'` 调用 `collab_set_status('x')`，B 以 `cmdId:'s-1'` 调用 `collab_set_status('y')`，随后 A 以相同参数重试
- **THEN** 两次 `set_status` 都提交，B 的调用不返回 A 的 seq 也不返回 `COLLAB_CMD_CONFLICT`；A 的重试返回 A 的原 seq，日志长度不变

#### Scenario: 兄弟条目对读取不可见
- **GIVEN** 空间 S 中有 `main` 写的条目 I0、戳 a 写的条目 Ia、戳 b 写的条目 Ib；`visible` 只对作者为 `main` 或 `ext.pet.locusId` 等于戳的主体返回真
- **WHEN** 戳 a 的 L 调用 `collab_read overview`、`collab_read since 0` 与 `collab_status`
- **THEN** 三者都含 I0 与 Ia、不含 Ib；`since` 中创建 Ib 的记录 `events` 为 `[]` 且 seq 保留；`collab_status` 的 `pending` 不因 Ib 产生任何项；`main` 的同样读取得到全部三条

#### Scenario: 公开记录引用隐藏记录仍能重放
- **GIVEN** 戳 b 创建条目 Ib（seq 3，不唤醒）；`main` 创建条目 I0，`ref: 3`
- **WHEN** 戳 a 的 L 调用 `collab_read overview` 与 `collab_status`
- **THEN** 两者成功返回，含 I0、不含 Ib；没有 `dangling ref` 类错误

#### Scenario: 同一提交中的 dispatch 不泄露兄弟消息
- **GIVEN** 戳 b 向在线的 `main` 发 `needsReply` 消息，其 `message/sent` 与 `dispatch/intended` 在同一提交
- **WHEN** 戳 a 的 L 调用 `collab_read since 0`
- **THEN** 该提交记录输出为 `events: []`；`overview` 的 `pendingDeliveries`/`inFlightDeliveries` 不含该投递

#### Scenario: 状态文本不能传话
- **GIVEN** 戳 a 的 L 调用 `collab_set_status('给 B 的话')`；`visible({kind:'statusText', name:'pet'})` 为假
- **WHEN** 戳 b 的 M 调用 `collab_read overview` 与 `since`
- **THEN** `overview.members.pet.statusText` 为空字符串；`since` 中该 `member/statusText` 事件被过滤

#### Scenario: 隐藏条目的标识不经任何字段泄露
- **GIVEN** 戳 b 创建条目，`itemId` 为 `zq7-secret-marker`
- **WHEN** 戳 a 的 L 调用 `collab_read overview` 与 `collab_status`，对两者的返回值做完整 JSON 序列化
- **THEN** 两个序列化字符串都不含 `zq7-secret-marker`；`overview` 的顶层键恰为白名单所列；`main` 的 `overview.itemSeq` 含该 id

#### Scenario: 不能借主会话的公开条目传话
- **GIVEN** `main` 创建条目 I0（无 requiredAcks）；戳 a 与戳 b 都能读到 I0
- **WHEN** 戳 a 的 L 调用 `collab_revise_item(I0, expectedRevision: 1, body: '给 B 的话')`
- **THEN** 返回 `COLLAB_ITEM_NOT_FOUND`，内核未收到命令，日志字节不变；戳 b 读到的 I0 正文仍是原文

#### Scenario: 可以修订自己的条目
- **GIVEN** 戳 a 创建条目 Ia（revision 1）
- **WHEN** 戳 a 的 L 以正确 revision 调用 `collab_revise_item(Ia)`
- **THEN** 修订成功，`item/revised` 的 `item.ext` 仍为戳 a

#### Scenario: 主会话的条目对子会话只读
- **GIVEN** `main` 创建 `requiredAcks:['pet']` 的条目 I1 与 `assignee:'pet'` 的 request R1；戳 b 能读到两者
- **WHEN** 戳 a 的 L 分别 `collab_ack_item(I1, 1)`、`collab_advance_request(R1, 'accepted')`、带 `ref` 指向 I1 创建 seq 的 `collab_send_message(to:'main')`
- **THEN** 前两者返回 `COLLAB_ITEM_NOT_FOUND`，第三者返回 `COLLAB_BAD_REF`；内核未收到命令，日志字节不变；戳 b 读到的 I1、R1 状态不变；戳 a 与戳 b 的 `collab_status` 的 `pending.acks`、`pending.requests` 都不含 I1、R1，`next` 不含对应建议

#### Scenario: 可以引用主会话发给自己的消息
- **GIVEN** `main` 向 `pet` 发消息 M（seq 9），接入方路由其目标为戳 a
- **WHEN** 戳 a 的 L 调用 `collab_send_message(to:'main', ref: 9, needsReply: true)`；戳 b 的 M2 调用同样的命令
- **THEN** 前者成功；后者返回 `COLLAB_BAD_REF`，内核未收到命令

#### Scenario: 不同 Locus 新开独立话题不继承其它根的额度
- **GIVEN** 戳 a 在自己的话题里连续发了 20 条被唤醒的 `needsReply` 消息，第 21 条被 `COLLAB_THREAD_LIMIT` 拒绝
- **WHEN** 戳 b 向 `main` 发第一条无 `ref` 的 `needsReply` 消息
- **THEN** 成功，不受 a 的额度影响

#### Scenario: 成员计数不进投影
- **GIVEN** 戳 b 向在线的 `main` 发 `needsReply` 消息，`main` 的内核 `wakeCount` 加一
- **WHEN** 戳 a 的 L 调用 `collab_read overview`
- **THEN** `members.main` 的键恰为 `name`、`kind`、`status`、`binding`、`statusText`（`binding` 只含 `channel`），不含 `wakeCount`；`main` 的同样读取含 `wakeCount`

#### Scenario: 不能修改、确认或引用兄弟条目
- **GIVEN** 戳 b 创建条目 Ib（revision 1）
- **WHEN** 戳 a 的 L 分别调用 `collab_revise_item(Ib, expectedRevision: 5)`、`collab_ack_item(Ib, 1)`、`collab_advance_request(Ib)`，以及带 `ref` 指向 Ib 创建 seq 的 `collab_create_item`
- **THEN** 前三者返回 `COLLAB_ITEM_NOT_FOUND`，不含 `currentRevision`；最后一个返回 `COLLAB_BAD_REF`；内核未收到任何命令，日志字节不变

#### Scenario: 无权调用者拿不到旧收据
- **GIVEN** 戳 b 以 `cmdId:'r-1'` 修订了自己的条目 Ib
- **WHEN** 戳 a 的 L 以 `cmdId:'r-1'` 与相同参数调用 `collab_revise_item(Ib)`
- **THEN** 返回 `COLLAB_ITEM_NOT_FOUND`，不返回 b 的结果

#### Scenario: 带戳调用者只能发给 main
- **WHEN** 戳 a 的 L 调用 `collab_send_message` 且 `to` 为 `pet` 或任何非 `main` 的值
- **THEN** 返回 `COLLAB_BAD_RECIPIENT`，内核未收到命令

#### Scenario: 戳在途变化时调用失效
- **GIVEN** L 以戳 a 通过入口，其 `collab_send_message` 停在内核的 presence 采样
- **WHEN** 接入方此时把 L 解析为戳 b，随后释放采样
- **THEN** 调用返回 `COLLAB_CALLER_UNAVAILABLE`，日志字节不变

#### Scenario: 超长或非对象的戳视为未解析
- **WHEN** 接入方为 L 返回 1025 字节的戳，或戳为数组
- **THEN** L 调用任一协作工具返回 `COLLAB_CALLER_UNAVAILABLE`

#### Scenario: visible 可沿 ref 链查前序记录
- **GIVEN** 戳 a 写消息 Ma（seq 5）；`main` 发给 `pet` 的消息 M（seq 9，`needsReply:false`，`ref: 5`）；接入方 `visible` 对作者为 `main`、`to` 为 `pet` 的消息，经 `lookup.recordAt` 沿 ref 找到最近的戳并与调用者戳比较
- **WHEN** 戳 a 的 L 与戳 b 的 M2 分别调用 `collab_read since 0`
- **THEN** L 的结果含 M，M2 的结果不含 M；`visible` 被调用时 `lookup.recordAt(5)` 返回 Ma

#### Scenario: 不提供 visible 时不投影也不做写授权
- **GIVEN** 接入方未实现 `visible`
- **WHEN** 托管调用者 `collab_read since 0` 并修订任意条目
- **THEN** 返回全部记录；修订按内核规则执行
