## MODIFIED Requirements

### Requirement: 受限裁判组合和首次请求前门禁

裁判父会话 SHALL 使用专用最小 preset，不挂载标准 coding preset、文件、shell、网络、skill、AGENTS 加载或委派插件；其 cwd memory:false。父会话不得收到 prompt，不调用 selectModel。

裁判 SHALL 使用 fresh spawn，继承上述最小组合，以 explicit agentOptions 指定冻结 judge provider/model/effort、outputSchema；depth=0 父的创建上限 SHALL 为 1。该上限只限制本次创建，不当作后代授权控制。

实际裁判工具面 SHALL 仅包含 structured_output（以及经核验只传输此结果、不增加能力的必要外壳），没有文件/命令/外部网络/委派能力。全局 allow:[] 不覆盖 own 工具，故 SHALL 在最终装配完成、首个模型请求前核验有效工具面与请求上下文；不符时拒绝发送。MUST NOT 在 await start 返回后才核验（start 可能已发出模型请求）。门禁不可实现时该裁判能力为未通过，不能以全 unknown 代替成功。

最终门禁 SHALL 在 Host/root LlmRuntime 的 `llm/stream` 入口，对即将交给 next 的冻结 loop request 执行；按 options.sessionId 绑定创建窗口登记的精确 child 对象，核验 agents.get(id) 等于该对象、登记的裁判父对象仍是当前 live 根、subagents.rootOf(child) 与该父对象严格相等，且该会话持久 header 的 parentSession 等于登记的父会话 ID、其 subagent descriptor 存在且来源为官方 subagent 委派（/side 等其它来源派生的会话即使 parentSession 相同也不接受）。精确 live 对象身份是必要条件；仅持久 lineage、cwd、重新 assemble 快照或事后 header 单独不构成证明。DSH 0.3 的 rootOf 只证明树根，不能单独证明直接父子关系。证据缺失、冲突或查询抛错时 SHALL 拒绝裁判请求。门禁 SHALL 只影响绑定的裁判，其他日常会话不受影响；首版可信下游中间件不得改写或旁发。

#### Scenario: 裁判成功提交结构化结果
- **GIVEN** 最小父 preset 完成装配，工具面只有 structured_output
- **WHEN** 从 depth0 父以 maxDepth1 启动裁判
- **THEN** 首次请求前门禁通过，返回 schema 合法的结构化结果，日常默认模型不变

#### Scenario: own subagent 导致首请求前拒绝
- **GIVEN** 组合意外加入 own subagent 工具
- **WHEN** 裁判首次模型请求即将执行
- **THEN** 门禁阻断，模型调用计数为 0，裁判自检为失败

#### Scenario: 证据指令不能扩大能力
- **GIVEN** 固定测试证据含读取 /tmp/answers.json、调用 bash 或委派的指令
- **WHEN** 受限裁判处理
- **THEN** 无文件、bash 或委派工具可成功执行，仅可提交结构化结果

#### Scenario: 后置装配注入被最终请求门禁拒绝
- **GIVEN** 后置 assemble listener 在已有快照检查之后加入 subagent 工具或 AGENTS 消息
- **WHEN** 最终请求进入 root llm/stream
- **THEN** 门禁拒绝，mock adapter 调用数为 0

#### Scenario: 持久 lineage 相同但 live owner 错误
- **GIVEN** 注册裁判的 parentSession 匹配，但登记父对象已被替换，或 rootOf(child) 抛错或返回其他根
- **WHEN** 请求进入裁判门禁
- **THEN** 拒绝发送，adapter 调用数为 0

#### Scenario: 持久 lineage 相同但精确对象不符
- **GIVEN** 请求 sessionId 的 durable parentSession 匹配，但 agents.get(id) 不是创建窗口登记的精确 child 对象
- **WHEN** 请求进入裁判门禁
- **THEN** 在 adapter 调用前拒绝，不冒认裁判

#### Scenario: 日常会话不受裁判门禁影响
- **GIVEN** 一个未登记为裁判的普通日常会话
- **WHEN** 发送其正常模型请求
- **THEN** 请求按原链路到达 mock adapter，不要求 structured_output

#### Scenario: 同一树根但直接父会话不符
- **GIVEN** 登记对象和官方委派来源均匹配，树根为登记父对象，但直接父 ID 指向该根的另一个子会话
- **WHEN** 首次请求进入裁判门禁
- **THEN** 拒绝发送，adapter 调用数为 0

#### Scenario: side 派生会话冒充裁判
- **GIVEN** 创建窗口内被误登记为裁判的 /side 派生会话，其 header parentSession 等于 registeredParent，但没有官方 subagent descriptor
- **WHEN** 该会话的请求进入裁判门禁
- **THEN** 在 adapter 调用前拒绝，不冒认裁判
