## ADDED Requirements

### Requirement: 工作会话安静时自动受理待办

Host SHALL 在配对工作主会话**安静**时自动受理分配给它的最早一条 `open` 待办，不设开关（所有者 2026-11-26 决定）。安静指：该工作主会话有现行 locus 配对，且未加载，或已加载、没有进行中的轮次、输入队列可读且为空；任一条件无法证明时 MUST NOT 自动受理。自动受理 SHALL 与所有者受理走同一条"校验待处理 → 投递跟进 → 置已受理"链路，失败语义相同（投递失败保持 `open`、不自动重投，只记结构化日志），不产生飞书出站。

每次安静时刻 SHALL 只受理一条；Host SHALL 在待办登记成功后，以及该工作主会话每次轮次结束后重新检查。同一工作主会话的检查 MUST NOT 并发执行。人发出的消息排在队列中时会话不安静，因此人工交互 SHALL 先于自动受理。

自动受理投递的跟进正文 SHALL 以与所有者受理相同的固定首行开头并注明由 Pet 自动受理，并 SHALL 提示：该待办未经所有者逐条确认，不可逆、越出原有权限或需要人拍板的操作先在工作主会话中问本机用户。跟进轮次的权限上限仍为工作主会话自身的 preset 与权限。

#### Scenario: 工作会话安静时自动受理最早的待办
- **GIVEN** 工作主会话没有进行中的轮次、队列为空，台账中有两条 `open` 待办
- **WHEN** 一条新待办登记成功，或该会话的一个轮次结束
- **THEN** Host 受理其中登记最早的一条并投递跟进，另一条保持 `open`

#### Scenario: 有人交互时不自动受理
- **GIVEN** 工作主会话正在运行轮次，或队列中有消息
- **WHEN** Host 检查是否自动受理
- **THEN** 不受理任何待办；该轮次结束后再次检查

#### Scenario: 自动受理投递失败保持待处理
- **WHEN** 自动受理时向工作主会话的跟进投递失败
- **THEN** 待办保持 `open`，Host 记录日志，不自动重投

#### Scenario: 自动受理的跟进正文注明来源
- **WHEN** Host 为一次自动受理组装跟进正文
- **THEN** 正文以固定首行开头、注明由 Pet 自动受理，并提示不可逆或需要人拍板的操作先问本机用户

## MODIFIED Requirements

### Requirement: 子会话判定请求意图并据此选择结局

子会话 SHALL 对每条 current Delivery 判定其属于**信息交换**（同步、问询、解释、定位）、**要求干活**（修改代码、修复缺陷）、**仅提示关联**（本 bot 只是被抄送、举例或告知另一方联系人，且没有要求本 bot 行动）还是**确实歧义**，并据此选择当场答复、登记待办、静默结算或澄清。判定 SHALL 由子会话结合请求文本与 Host 提供的结构化 addressing 事实做出；Host MUST NOT 对消息内容做分类，也 MUST NOT 依据关键词、其它 bot mention 或固定句式自动改写判定结果。

信息交换 SHALL 先问后查：子会话 SHALL 先以 `locus_ask_parent` 向 locus 主会话询问；只有当 locus 主会话以 `locus_reply_child` 明确答复没有相关记录，或 `locus_ask_parent` 返回失败时，才 SHALL 用自己的只读能力自行查找。等待答复期间 current Delivery 由既有 deadline 规则保留，子会话可按既有规则用 `pet_locus_wait` 延长。本要求 MUST NOT 承诺\"等待超时后自行查找\"：到达 deadline 的 Delivery 按既有规则进入 `expired` 并撤销发送能力，此后子会话即使被唤醒也 MUST NOT 借该 Delivery 回复，迟到的父答复 MUST NOT 消费后续 Delivery——Host 在答复送达前核对答复携带的询问引用仍对应 current Delivery（见 `pet-locus-collaboration`「子会话读共识与 locus 主会话工具」）；送达后才换代的情况是已知局限。子会话自查后仍看不到所需内容（没有权限、目标机器不可达、项目中没有资料）时，MUST NOT 仅因自身只读就答复无法处理：本 Delivery 尚未请求过代查时 SHALL 再次 `locus_ask_parent`，注明已自查但看不到及原因并请求工作主会话代查；locus 主会话仍答复\"请自查\"（有人正在与工作主会话交互）时，SHALL 经 `pet_locus_track` 登记待办并如实答复已交给工作主会话、尚未开始。只有确实无需项目事实即可回答的问题（如问候、确认收到、对上一条答复的复述）可以不询问直接答复。

答复正文 SHALL 默认用业务口径：第一句给结论，正文保持简短，不复述问题，不写"我已/我先"一类过程叙述；MUST NOT 主动给出文件路径、函数、变量、RPC 或接口名，除非提问人要求实现细节或来源，或这些名字本身就是问题的答案。提问人追问时再补细节。

权限边界 MUST NOT 依赖该判定：locus 仍默认只读，判定为"要求干活"MUST NOT 使子会话获得任何写能力，判定为其它类别也 MUST NOT 使其获得飞书旁路出站能力。误判的唯一后果是结局选择不当，MUST NOT 导致越权。

信息交换、要求干活和仅提示关联三类确定结局都 SHALL 经既有 `pet_locus_finish` 结算该 Delivery；判定本身 MUST NOT 成为第二个完成入口。仅提示关联 SHALL 使用 `no-reply` 和非空审计原因，MUST NOT 发送业务正文，也 MUST NOT 用 `pet_locus_wait` 将该 Delivery 留在队头。

#### Scenario: 信息交换当场答复
- **WHEN** 子会话判定一条 Delivery 属于信息交换，并已得到答案
- **THEN** 它以 `pet_locus_finish` 的 `reply` 提交答案，不登记待办

#### Scenario: 信息交换先问主会话
- **WHEN** 子会话判定一条需要项目事实的 Delivery 属于信息交换
- **THEN** 它在调用任何文件读取或搜索工具之前先调用 `locus_ask_parent`，current Delivery 保持未结算等待答复

#### Scenario: 主会话无记录后自行查找
- **GIVEN** 子会话已就一条信息交换 Delivery 调用 `locus_ask_parent`
- **WHEN** locus 主会话答复"工作会话没有相关记录，请自查"
- **THEN** 子会话才用自己的只读能力查找，并以查到的结论答复；答复不宣称该结论来自工作会话

#### Scenario: 自查看不到时请求代查而不是拒绝
- **GIVEN** 子会话收到\"工作会话没有相关记录，请自查\"，自身只读能力看不到所需内容
- **WHEN** 它处理该 Delivery
- **THEN** 它再次调用 `locus_ask_parent` 请求工作主会话代查；不以"本入口只读"为由直接答复无法处理

#### Scenario: 代查不可行时登记待办
- **GIVEN** 子会话已请求代查，locus 主会话仍答复\"请自查\"
- **WHEN** 它处理该 Delivery
- **THEN** 它以 `pet_locus_track` 登记待办，答复已交给工作主会话、尚未开始

#### Scenario: 询问失败后自行查找
- **WHEN** `locus_ask_parent` 返回确定性失败原因（例如投递失败）
- **THEN** 子会话直接用自己的只读能力查找并答复，不再等待父答复

#### Scenario: 询问已投递但始终没有答复
- **GIVEN** 子会话已就 Delivery D 调用 `locus_ask_parent` 并投递成功，locus 主会话始终没有答复
- **WHEN** D 到达 deadline
- **THEN** D 按既有规则进入 `expired`，没有业务正文发出，队列推进；此后子会话对 D 调用 `pet_locus_finish` 被拒

#### Scenario: 父答复在 Delivery 过期后才到达
- **GIVEN** D 已 `expired`，同一入口的下一条 Delivery E 已成为 current
- **WHEN** locus 主会话此时才调用 `locus_reply_child` 答复 D 的询问
- **THEN** Host 以"询问已过期"拒收，子会话收不到该答复；D 保持 `expired`，E 保持 current 且未被结算

#### Scenario: 默认业务口径
- **WHEN** 提问人只问某个功能"是什么逻辑"，没有要求实现细节
- **THEN** 答复第一句是结论，正文不含文件路径、函数名、变量名或 RPC 名

#### Scenario: 追问实现细节时补充
- **WHEN** 提问人在后续消息里要求说明具体在哪个文件、哪个接口
- **THEN** 子会话在新的答复中给出文件或接口名

#### Scenario: 要求干活登记待办
- **WHEN** 子会话判定一条 Delivery 属于要求干活
- **THEN** 它先登记待办，再以 `pet_locus_finish` 的 `reply` 回执受理事实，MUST NOT 尝试直接修改文件

#### Scenario: 仅提示另一 bot 作为联系人
- **WHEN** 消息同时 at 本 bot 与另一个 bot，但语义只是告诉另一方"有问题可以找本 bot"，没有请求本 bot 回答或执行
- **THEN** 子会话以 `pet_locus_finish(no-reply)` 静默结算并记录 reference-only 原因，队列继续推进

#### Scenario: 多 bot 语义不明确
- **WHEN** 消息同时 mention 多个参与方，且结合结构化 addressing 与文本仍无法确认本 bot 是任务对象还是关联方
- **THEN** 子会话按确实歧义处理，不把"出现其它 bot"本身当成 reference-only

#### Scenario: 误判不产生越权
- **WHEN** 子会话把一条信息交换请求误判为要求干活并尝试写入文件
- **THEN** 写入仍按现行权限模型被拒绝，判定结果 MUST NOT 作为授予写能力的依据

### Requirement: 待办生命周期与 Delivery 结算解耦

登记待办 MUST NOT 使该 Delivery 长期保持 current。登记完成后，子会话 SHALL 经既有 `pet_locus_finish` 以 `reply` 当场结算并回执受理事实，队列按既有规则前进。

待办自身 SHALL 长期存活，其状态变化 MUST NOT 产生新的飞书出站正文、表情或 Delivery。系统 MUST NOT 把待办的未完成状态表述为对应请求尚未答复，也 MUST NOT 把 Delivery 的已结算表述为该事项已完成。

待办 SHALL 具备可推进的状态，至少区分待处理、已受理、已完成与已放弃；状态变化 SHALL 记录操作时间。状态与 request 进度一一对应：待处理 = `open`、已受理 = `accepted`、已完成 = `done`、已放弃 = `rejected`。状态 SHALL 只经以下路径改变：(a) 所有者经管理面处置，由 Pet 以 `pet-locus` manager 身份代为记账，不唤醒任何成员；(b) 工作主会话安静时由 Host 自动受理（见「工作会话安静时自动受理待办」）；(c) 干活主会话作为承接方自行推进（`open → accepted|rejected`、`accepted → done|rejected`）。终态通知按内核规则发给条目作者 locus 主会话，MUST NOT 因此开启子会话轮次或产生飞书出站。登记方子会话 MUST NOT 自行推进状态。

已受理 SHALL 表示该事项已实际开工。主会话自行受理时它本人就是执行者，不需要投递；除此之外，系统产生该状态的路径 SHALL 只有所有者受理或 Host 自动受理触发的一次成功完成的投递。系统 MUST NOT 把已受理表述为仅完成了一次标记，也 MUST NOT 向所有者提供任何只改状态而不投递的动作。

系统 MUST NOT 依据一条待办处于已受理来断言其跟进任务确已送达；送达与否由该次受理操作的一次性回执表达，不由行状态反推。据此，来源不明的已受理记录 MUST NOT 破坏任何不变量。

所有者 SHALL 仍可不经受理直接把待处理的待办标记为已完成或已放弃；该直达路径 MUST NOT 触发任何投递。

#### Scenario: 登记后队列继续前进
- **WHEN** 子会话登记待办并结算该 Delivery，backlog 中还有下一条合格消息
- **THEN** 下一条消息按既有规则成为 current 并被投递，不因待办未完成而阻塞

#### Scenario: 回复完成不等于事情做完
- **WHEN** 一条要求干活的请求已回执受理且 Delivery 已结算
- **THEN** 对应待办仍为待处理，系统不把它呈现为已完成

#### Scenario: 待办状态变化不外发
- **WHEN** 所有者在管理面把一条待办标记为已完成
- **THEN** 系统不向原飞书入口发送任何正文或表情

#### Scenario: 子会话不能推进待办状态
- **WHEN** 子会话尝试推进一条自己登记的待办
- **THEN** 子会话没有任何可推进待办的工具，状态不变

#### Scenario: 主会话做完后自行标记完成
- **GIVEN** 一条待办经所有者受理已为已受理，干活主会话完成了跟进工作
- **WHEN** 干活主会话经 `collab_advance_request` 推进为 `done`
- **THEN** 待办在管理面显示为已完成；终态通知发给 locus 主会话，子会话不开启轮次，系统不向飞书发送任何内容

#### Scenario: 不经受理直接了结
- **WHEN** 所有者对一条待处理的待办直接标记已完成或已放弃
- **THEN** 该待办进入对应终态，系统不向任何主会话投递跟进任务，台账提交不含任何唤醒
