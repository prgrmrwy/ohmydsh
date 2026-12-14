## MODIFIED Requirements

### Requirement: 子任务路由退化链
受管子会话首次请求前，系统 SHALL 按以下顺序确定 route。记 P 为 provider（显式指定值，否则为创建快照中的父 provider），M0、E0 为创建快照中的父模型与 effort，“目录”指 P 的实时目录，“可用”指：该 provider/model 在目录中、在官方子会话允许列表中（以运行体当前公开的允许路由为准；读取接口缺失、抛错或返回非预期形状时，该列表视为不可用，所有候选按不可用处理并照常告警，MUST NOT 静默放行）、在父会话 captured allowlist（存在时）中，且 effort 属于该模型支持序列并不超过 effort 上限。允许列表 MUST 对每个候选校验，包括 M0；系统 MUST NOT 为任何模型豁免允许列表。
1. **能力槽**：未显式指定模型且 M0 的家族已知时，按「模型家族策略注册表」的能力槽解析规则在目录中找槽位模型。effort 取显式 effort，否则按 depth 计算；候选可用则采用。
2. **保持模型、按 depth 调 effort**：第 1 步未采用时，模型取显式模型，否则 M0；effort 取显式 effort，否则按 depth 计算；可用则采用。
3. **父会话 effort**：仅当**未显式指定 effort**、第 2 步因按 depth 计算的 effort 不可得或不可用而未采用时，以第 2 步的模型与 E0 组成候选；可用则采用。
4. **不改写并告警**：以上均未采用，或子任务 Jev 失败/取消/返回 `insufficient_context`，或写入 route（子会话 `agent/created`）前根会话已离开 `AUTO`，或首次请求前发现初始决策中断（冷恢复后记录为 `recommended` 且无 route）时，系统 MUST NOT 改写该请求（交给 DSH 默认行为），写入 `status: "unsupported"` 与闭集 `reason`，并按「子任务未路由告警」告警。闭集为：`jev-<失败类别>`、`jev-cancelled`、`needs-context`、`mode-changed`、`interrupted`、`no-usable-route`、`explicit-unavailable`（显式指定的模型或 effort 在第 2 步不可用时使用）。

已有 route 的子会话每次请求 SHALL 重新校验当前目录、允许列表、存在的父 captured allowlist 与 effort cap；不满足或服务不可用时拒绝该次请求，模型请求数为零，记录保持不变、不重判、不换模型。此安全拒绝独立于首次路由退化链。

子初始判断 SHALL 捕获根模式 epoch，在每次异步 Jev/目录返回后以及保存 route 前复核。epoch 改变（包括 AUTO→MANUAL→AUTO）时丢弃旧结果，以 unsupported/mode-changed 结束，不写新 decision、根 disabled 或旧 Jev 失败 notice；可写 mode-changed notice。取消信号已中止时 MUST NOT 通过退化继续发请求，实际取消由宿主保持。

显式指定的维度 MUST NOT 被替换：显式 effort 不可用时不进入第 3 步。系统 MUST NOT 更换 provider，MUST NOT 选用第 1 步槽位与 M0/显式模型以外的模型。

决策记录 SHALL 满足以下状态组合，写入严格校验，读取时不满足即按「旧配置与旧记录只读兼容」fail closed：`recommended`（无 `actual`）；`applied`（有 `route` 与 `actual`）；`failed`（有 `route`，实际请求不匹配）；`unsupported`（无 `route` 与 `actual`）。新写入的 `unsupported` 的 `reason` MUST 属于上述闭集；读取时 `unsupported` 以及旧状态 `needs-context`、无 `route` 的 `failed` 接受任意不超过 240 字的 `reason`。读取到无 `route` 的 `unsupported`、`needs-context` 或 `failed` 时 SHALL 原样放行且不重新判断；有 `route` 的 `failed` 继续拒绝请求。

#### Scenario: 能力槽可用时按能力选模
- **GIVEN** 父会话 `codex` / `gpt-6.1-sol` / `medium`；目录与允许列表含 `gpt-6-luna`（支持 `low..xhigh`）；Jev 返回 bounded/baseline
- **WHEN** 创建受管子会话并发出首个请求
- **THEN** 请求为 `codex` / `gpt-6-luna` / `high`，记录 `applied`

#### Scenario: provider 没有能力槽模型时保持父模型
- **GIVEN** 父会话 `traex` / `GPT-5.6-Sol` / `medium`；traex 目录只有 `GPT-5.6-Sol`（支持 `low..xhigh`，目录默认 `medium`），允许列表含 `traex` / `GPT-5.6-Sol`；Jev 返回 bounded/higher
- **WHEN** 创建受管子会话并发出首个请求
- **THEN** 请求为 `traex` / `GPT-5.6-Sol` / `high`；记录 `applied`；provider 未变为 `codex` 或任何 Magpie provider

#### Scenario: 父模型不在允许列表时不改写
- **GIVEN** 父会话 `traex` / `GPT-5.6-Sol` / `medium`；traex 目录同上；允许列表分别为空、`disabled`、服务不可用
- **WHEN** 三种情况下各创建受管子会话并发出首个请求，Jev 返回 bounded/higher
- **THEN** 三个请求均与官方合成配置深度相等；记录均为 `{status: "unsupported", reason: "no-usable-route"}`

#### Scenario: depth effort 不可得时用父会话 effort
- **GIVEN** 父会话 `traex` / `GPT-5.6-Sol` / `medium`；目录支持 `low..xhigh` 但无目录默认、该模型也不在 `effortStarts` 中；允许列表含该模型；Jev 返回 bounded/higher
- **WHEN** 创建受管子会话并发出首个请求
- **THEN** 请求为 `traex` / `GPT-5.6-Sol` / `medium`，记录 `applied`

#### Scenario: 父会话 effort 也不可用时不改写并告警
- **GIVEN** 父会话 `traex` / `GPT-5.6-Sol` / `max`；目录只支持 `max`；允许列表含该模型；Jev 返回 bounded/baseline
- **WHEN** 创建受管子会话并发出首个请求
- **THEN** 请求与官方合成配置深度相等；记录 `{status: "unsupported", reason: "no-usable-route"}`；根会话状态出现 `childNotice`；无抛错

#### Scenario: 子任务 Jev 失败不改写
- **GIVEN** 根会话为 `AUTO`，子任务 Jev 返回 402
- **WHEN** 创建受管子会话并发出首个请求
- **THEN** 请求与官方合成配置深度相等；记录 `reason` 为 `jev-insufficient-credits`；根会话仍为 `AUTO` 且无 `disabled`；Jev 不重试

#### Scenario: 显式维度不可用时不替换
- **GIVEN** 根会话为 `AUTO`，effort 上限 `high`；父会话 `claude` / `claude-opus-5-5` / `medium`；目录与允许列表含 `claude-haiku-5-5`（支持 `low..xhigh`）与 `claude-opus-5-5`（只支持 `low`、`medium`）
- **WHEN** 分别以官方工具显式给出 `{model: claude-haiku-5-5, reasoning_effort: xhigh}`、`{reasoning_effort: xhigh}`、`{reasoning_effort: turbo}` 创建受管子会话（DSH 原生校验均已允许创建），各发出首个请求
- **THEN** 三个请求均与官方合成配置深度相等；记录 `reason` 均为 `explicit-unavailable`；第一个的 Jev 请求数为 0；没有任何请求的 effort 被改为 `medium` 或 `high`

#### Scenario: 只显式 effort 时能力槽须支持该 effort
- **GIVEN** 父会话 `claude` / `claude-opus-5-5` / `medium`；目录与允许列表含 `claude-haiku-5-5`（只支持 `low`、`medium`）与 `claude-opus-5-5`（支持 `low..xhigh`）；Jev 返回 bounded/baseline
- **WHEN** 以显式 `{reasoning_effort: high}` 创建受管子会话并发出首个请求
- **THEN** 请求为 `claude` / `claude-opus-5-5` / `high`

#### Scenario: 不改写的记录在重启后不重判
- **GIVEN** 三个子会话记录：`{status: "unsupported", reason: "no-usable-route"}`、旧 `{status: "needs-context", reason: "任务目标或范围不足"}`、旧 `{status: "failed", reason: "初始判断已取消"}`，均无 route
- **WHEN** 插件重启后各子会话再次发出请求
- **THEN** 三个请求均与官方合成配置深度相等，Jev 请求数为 0，无抛错

#### Scenario: 矛盾的记录组合被拒绝
- **GIVEN** 四个子会话记录：`unsupported` 但含 `route`；`applied` 但无 `route`；`recommended` 但含 `actual`；有 `route` 的 `failed`
- **WHEN** 各子会话发出请求，并尝试写入 `{status: "unsupported", reason: "whatever"}`
- **THEN** 四个请求均被拒绝，模型请求与 Jev 请求数均为 0；该写入抛错

#### Scenario: 冷恢复时初始决策中断
- **GIVEN** 子会话记录为 `recommended` 且无 route，插件已重启（内存中无 pending）
- **WHEN** 该子会话发出首个请求
- **THEN** 请求与官方合成配置深度相等；记录改写为 `{status: "unsupported", reason: "interrupted"}`；Jev 请求数为 0

#### Scenario: 已有 route 实时门禁失败仍拒绝
- **GIVEN** C 已应用 high route；分别发生 cap 降为 medium、允许列表撤销目标、目录不可用、允许列表不可用
- **WHEN** C 在各条件下发下一请求，含插件重启后的请求
- **THEN** 各次均被拒绝，模型与 Jev 请求数为零；C 记录字节不变；无新路由

#### Scenario: 子判断期间模式往返使旧结果失效
- **GIVEN** 根为 AUTO，子 Jev 或目录请求 pending
- **WHEN** 分别执行 AUTO→MANUAL、AUTO→MANUAL→AUTO，随后旧 Jev 返回成功或402（四组组合），或旧目录返回成功
- **THEN** 无 route 改写；记录 unsupported/mode-changed；不重判、无根 disabled、无 jev-insufficient-credits notice，无新 decision

#### Scenario: 同一步重试前门禁失效
- **GIVEN** 受管子会话 C 的 high route 首次请求通过核验，provider 返回可重试错误，`agent/request-error` 返回 retry
- **WHEN** 重试前 effort cap 降为 medium（或允许列表撤销该目标、目录不可用）
- **THEN** 重试那次的 `agent/request` 核验抛出可诊断错误，第二次 adapter 调用次数为 0；route 与 C 的选择不变

#### Scenario: 目标运行体上允许列表按官方接口读取
- **GIVEN** 运行体为 DSH 0.3，官方子会话允许列表仅含父模型 M0，实时目录、effort 上限及已有父快照均允许该选择，Jev 判断成功且无显式覆盖
- **WHEN** 根会话为 `AUTO`，派发一个受管子会话
- **THEN** 系统从官方当前允许路由读出 M0 可用，按退化链得到 route；记录的 `reason` 不是 `no-usable-route`

#### Scenario: 允许列表接口不可读时不放行
- **GIVEN** 官方允许列表的读取接口缺失、抛错或返回无效结构，首次派发时没有显式模型或 effort，Jev 判断成功且仍处于 AUTO
- **WHEN** 派发受管子会话
- **THEN** 没有任何候选被视为可用，写入 `status: "unsupported"` 与 `reason: "no-usable-route"` 并告警；请求不被改写

### Requirement: 旧配置与旧记录只读兼容
配置文件中的 `policy`、`mainEfforts`、`childRoutes` SHALL 在读取时被忽略：不影响任何路由，不使设置状态变为 `invalid`。设置读取响应 SHALL 以 `deprecated` 数组（按字母序）列出文件中存在的这些键；设置页在该数组非空时 SHALL 显示说明：这些旧映射已不再生效，下次保存设置时移除。保存设置 SHALL 不再写出这些键；提交含这些键的补丁 SHALL 按未知字段拒绝，配置文件字节不变。会话状态文件中的 `previous` 字段 SHALL 继续可读，系统不再写入新值。`judgements.jsonl` SHALL 不再被写入，保留供用量报告只读。`label` 端点收到 `label` 参数时 SHALL 返回 4xx 且不写入任何文件。子会话决策记录读取时 SHALL 只额外接受三个历史键 `version`（值为 1）、`policyVersion`（字符串）、`mappingVersion`（字符串），读取后丢弃；其它未知键、形状错误、身份不符一律 fail closed；写入 SHALL 严格校验，不含历史键。DSH 0.3 升级后，已有决策记录的 `path: "teammate"` SHALL 继续可读，并按既有身份、恢复和请求门禁处理，无需迁移该字段；经 `subagent` 新建的受管子会话（含 Team 成员）初始记录的 `path` SHALL 为 `ordinary`。

#### Scenario: 旧映射配置不影响路由并在保存时移除
- **GIVEN** 配置文件为 `{policy: "legacy", decisionToast: true, mainEfforts: {codex: {simple: "medium"}}, childRoutes: {claude: {simple: {model: "claude-haiku-5-5", reasoningEffort: "high"}}}}`；AUTO 主会话主模型 `claude-opus-5-5`，Jev 判 depth `baseline`
- **WHEN** 发出主请求，读取设置，然后只提交 `{decisionToast: false}`
- **THEN** 主请求 effort 为 `medium`；设置读取 `configStatus` 为 `ok`，`deprecated` 为 `["childRoutes", "mainEfforts", "policy"]`，设置页显示“不再生效”说明；保存后文件恰为 `{decisionToast: false}`，再次读取 `deprecated` 为空

#### Scenario: 提交旧映射字段被拒
- **GIVEN** 配置文件只含 `{defaultMode: "AUTO"}`
- **WHEN** 分别提交 `{policy: "legacy"}`、`{mainEfforts: {claude: {simple: "low"}}}`、`{childRoutes: {}}`
- **THEN** 三次都返回字段错误，配置文件字节不变

#### Scenario: 旧判档账本不再增长且标注参数被拒
- **GIVEN** `judgements.jsonl` 已有 3 行；AUTO 会话完成两个用户回合，其回复 m1 已绑定分配决策
- **WHEN** 读取该文件，并以 `{sessionId, messageId: m1, label: "simple"}` 调用 `label` 端点
- **THEN** 文件仍为 3 行；端点返回 4xx，反馈账本与 `judgements.jsonl` 均无新增行

#### Scenario: 决策记录只容忍已知的历史键
- **GIVEN** 五个决策记录文件：合法旧记录（含 `version: 1`、`policyVersion`、`mappingVersion`）；在合法记录上多一个 `task` 键；多一个拼错的 `rout` 键；`version: 2`；`childId` 与文件对应 id 不同
- **WHEN** 对应子会话发出请求
- **THEN** 第一个按记录 route 恢复；其余四个都拒绝请求，错误含“无法恢复”，模型请求与 Jev 请求数均为 0；写入含 `task` 键的记录同样抛错

#### Scenario: 绑定标记存在但记录缺失或损坏
- **GIVEN** 子会话已有绑定标记，记录文件被删除，或绑定标记内容与 id 不符
- **WHEN** 该子会话发出请求
- **THEN** 请求被拒绝，模型请求与 Jev 请求数均为 0，不重新判断、不继承父会话配置

#### Scenario: 旧 teammate 决策按原 route 恢复
- **GIVEN** 旧 Team 成员已有合法绑定和 `path: "teammate"` 的 applied 决策记录，直接父身份一致且既有请求门禁允许该 route
- **WHEN** 升级到 DSH 0.3 后读取该决策，并恢复该子会话发出下一次请求
- **THEN** 记录可读，保留 `path: "teammate"`，请求使用原 route，Jev 请求数为 0

### Requirement: 用户回合与 Jev 输入
系统 SHALL 只在 step 1 的 `agent/pre-step` 中、先执行 `await next()` 得到 `PreStepDecision` 后判定主会话用户回合并请求 Jev：结果为 `reject` 时 MUST NOT 请求 Jev、MUST NOT 记录本回合决定；结果为 `enter` 时只使用其 `messages`。**合格消息**为该次领取消息中 `source.kind` 严格等于 `"user"` 的消息；其它来源（含 `agent-instructions`、`plugin`、`plugin:<id>`、`runtime-context`、`time-context`、`skill-catalog`）与缺失 `source` 的消息 MUST NOT 贡献输入。合格消息数为 0 的回合不是用户回合，沿用上一用户回合的 depth 且不请求 Jev；首个用户回合之前无 depth 时不改写。分类输入为合格消息按领取顺序、消息内按块顺序的 `text` 块文本，以 `"\n"` 连接，经 `redact` 后取 `.slice(0, 8000)`；非文本块不贡献。决定 SHALL 按 (agent, turn) 保存，同回合后续请求（含同 turn/step 的错误重试）复用该决定。`origin = "subagent"` 会话 MUST NOT 走主会话判断；其路由只按「AUTO 决策与执行」处理；判断输入为绑定窗口中创建它的官方 `subagent` 工具调用（含 Team 模式下的 fresh 创建）参数里的任务文本 `prompt`，即子会话首条 user 消息的内容，运行体为子会话注入的非 user 消息不贡献输入。同一绑定窗口内由插件另建的子会话无法与工具调用区分，沿用已接受的绑定限制。

#### Scenario: 步骤被拒时不请求 Jev
- **GIVEN** 会话为 `AUTO`，下游 pre-step listener 对 step 1 返回 `{kind: reject}`
- **WHEN** 该步骤被提交
- **THEN** Jev 请求次数为 0，本回合无决定；之后同回合重新提交并 `enter` 时请求 Jev 1 次

#### Scenario: 首轮真实领取序列只取用户消息
- **GIVEN** step 1 领取消息依次为 `agent-instructions`（文本 A）、`plugin:dsh-memex`（文本 B）、`runtime-context`（文本 C）、`skill-catalog`（文本 D）、`user`（文本“修复登录 bug”）
- **WHEN** 构造分类输入
- **THEN** 分类输入恰为“修复登录 bug”

#### Scenario: 多条用户消息按序拼接并截断
- **GIVEN** step 1 领取两条 `user` 消息，第一条文本“先看日志”，第二条含文本“再改配置”与一个图片块；另有一条无 `source` 的消息（文本 X）
- **WHEN** 构造分类输入
- **THEN** 分类输入恰为“先看日志\n再改配置”；若拼接结果长度超过 8000，则等于其 `.slice(0, 8000)`

#### Scenario: 同回合与重试复用决定
- **GIVEN** 用户回合 T 首个请求已按 depth `higher` 输出 effort `high`
- **WHEN** 回合 T 内第 2 至第 5 个请求到达，其中一次为同 (turn, step) 的错误重试
- **THEN** 这些请求的 effort 均为 `high`，回合 T 内 Jev 请求次数为 1

#### Scenario: 非用户回合沿用上一 depth
- **GIVEN** 上一用户回合 depth 为 `higher`，会话为 `AUTO`，主模型 `claude-opus-5-5`
- **WHEN** 一个由子会话完成通知开启的回合发出首个请求
- **THEN** 该请求 effort 为 `high`，Jev 请求次数不增加

#### Scenario: 子会话不走主会话判断
- **GIVEN** 父会话为 `AUTO`，经官方 fresh 子会话工具创建子会话，工具参数 `prompt` 为“整理日志”；子会话首条进入消息另含运行体注入的非 user 指令
- **WHEN** 子会话 `agent/created` 中进行判断
- **THEN** 发往 Jev 的子任务 `state` 只含“整理日志”，不含注入指令文本；父会话本回合的决定与 Jev 请求次数不变

### Requirement: AUTO 受管子会话范围

AUTO SHALL 只路由**受管子会话**：在官方 `subagent` 工具执行上下文（AsyncLocalStorage）内，以 `source = "startup"` 创建、且 `parentSession` 等于执行该工具的会话的子会话。DSH 0.3 已移除官方 `spawn_teammate`，Team 模式下的 fresh 成员也经 `subagent` 创建并按同一规则判定；AUTO MUST NOT 因 `spawn_teammate` 工具名开启绑定窗口。判定在子会话 `agent/created` 时一次完成：此刻根会话须为 AUTO、直接父会话 provider 须可读，并同步采样父配置。记录字段 `parentSelection` 形状为 `{provider: string, model?: string, reasoningEffort?: string}`，provider 非空，缺少模型或 effort 时相应退化候选不可用；该字段对新建初始记录必填，旧记录读取允许缺失，旧无 route 的 recommended 冷恢复直接 interrupted，不从现有父配置补造快照。已有 `.bound` 或 `source` 不是 `startup`（含 resume）时 MUST NOT 重写绑定。

**已知限制（用户 2026-10-28 确认接受）**：官方 0.2.0-rc.2 的实测（`scripts/probe-managed-identity.mjs`）表明工具调用与目标子会话无法一一对应。DSH 0.3 继续按工具窗口、同父与 startup 绑定：工具执行窗口内若有插件以同一父会话直接创建子会话（含会发布 `subagent/catalog` 的服务直建），它与工具目标不可区分，会被一并视为受管。系统 MUST 在文档与 `childRouting` 说明中如实写明该限制，MUST NOT 声称能区分。窗口之外创建的插件子会话（如 Pet locus 按飞书消息创建）不受影响。

其余 `origin = "subagent"` 会话（官方工具 ALS 上下文外插件直接创建的子会话，如 Pet locus、根会话为 MANUAL 时创建的子会话、`subagent_fork` 创建的子会话（含 Team 模式）、父 provider 无法读取的子会话）SHALL 原样放行：MUST NOT 请求 Jev、MUST NOT 改写请求、MUST NOT 写决策记录或绑定标记、MUST NOT 抛错；`childRouting` 返回 `{status: "unsupported"}`。根会话之后切到 `AUTO` MUST NOT 使这些子会话变为受管。孙会话按同一规则判定，provider 与模型锚定其直接父会话。

受管子会话的完整性问题 SHALL 继续 fail closed（拒绝请求，不重新判断、不继承）：绑定标记存在但记录缺失或损坏、记录 `parentId` 与会话 `parentSession` 不符、已绑定 route 与实际请求头不符。

#### Scenario: 官方工具创建的子会话受管
- **GIVEN** 根会话 R 为 `AUTO`，provider `claude`、模型 `claude-opus-5-5`；目录与允许列表含 `claude-haiku-5-5`（支持 `low..xhigh`）；Jev 返回 bounded/baseline
- **WHEN** R 分别在普通模式和 Team 模式下经官方 `subagent` 工具 fresh 创建子会话 C，C 发出第 1 个请求
- **THEN** 两种模式下 C 均有绑定标记与 `path: "ordinary"` 的决策记录；请求为 `claude` / `claude-haiku-5-5` / `medium`；记录状态为 `applied`

#### Scenario: 插件直接创建的子会话原样放行
- **GIVEN** 根会话 R 为 `AUTO`
- **WHEN** 在官方创建工具的 ALS 上下文之外，以 `meta: {origin: "subagent", parentSession: R}` 直接创建子会话 L 并让其发出第 1 轮请求
- **THEN** 回合正常结束，无抛错；请求配置与官方合成配置深度相等；Jev 请求数为 0；L 无绑定标记与记录文件；`childRouting(L)` 为 `{status: "unsupported"}`

#### Scenario: MANUAL 时创建的子会话在切到 AUTO 后仍放行
- **GIVEN** 根会话 R 为 `MANUAL`，经官方 `subagent` 工具创建子会话 C
- **WHEN** R 切到 `AUTO` 后 C 发出下一次请求
- **THEN** 请求与官方合成配置深度相等，无抛错，Jev 请求数为 0，C 无记录文件

#### Scenario: fork 子会话与父会话一致
- **GIVEN** 根会话 R 为 `AUTO`，本回合 AUTO 已把 R 的 effort 设为 `high`
- **WHEN** R 分别在普通模式和 Team 模式下经官方 `subagent_fork` 创建子会话 F，F 发出第 1 个请求
- **THEN** 工具执行不抛错；F 的请求与官方合成配置深度相等；Jev 请求数不增加；F 无记录文件

#### Scenario: 孙会话以直接父会话为锚
- **GIVEN** 根会话 R 为 `AUTO`，受管子会话 C 已应用 route `claude` / `claude-sonnet-5-5` / `medium`
- **WHEN** C 经官方 `subagent` 工具创建 G，Jev 对 G 返回 bounded/baseline
- **THEN** G 受管，记录 `parentId` 为 C、`rootId` 为 R；G 的 route provider 为 `claude`

#### Scenario: 创建期间根会话离开 AUTO 则不受管
- **GIVEN** 根会话 R 为 `AUTO`，官方 `subagent` 工具已开始执行
- **WHEN** 在子会话 `agent/created` 之前 R 被切为 `MANUAL`，随后子会话 C 创建并发出首个请求
- **THEN** C 无绑定标记与记录文件；请求与官方合成配置深度相等；Jev 请求数为 0

#### Scenario: 恢复通知不重写已有绑定
- **GIVEN** 受管子会话 C 已有记录 route `claude` / `claude-haiku-5-5` / `medium`
- **WHEN** 插件重启后 C 以 `source = "resume"` 触发 `agent/created`，且此时处于另一次官方工具执行窗口内
- **THEN** C 的记录文件字节不变，不抛错；C 的下一次请求仍为原 route

#### Scenario: 工具窗口外创建的插件子会话不被接管
- **GIVEN** 根会话为 AUTO，官方 `subagent` 工具已执行完毕
- **WHEN** 插件随后分别以 `agents.create` 与 `subagents.startActivation` 创建同父子会话 L1、L2，各进入首轮
- **THEN** L1、L2 无绑定标记与记录，Jev 请求数为 0，请求与官方合成配置深度相等

#### Scenario: 同窗口同父插件旁支一并受管且如实说明
- **GIVEN** 根会话 R 为 AUTO、父 provider 可读；目录、允许列表和 effort 支持目标 route；Jev 固定返回 bounded/baseline
- **WHEN** 分别在普通模式和 Team 模式下，在官方 `subagent` 的 ALS 上下文内、实际工具目标创建之前，以 R 为父调用 `subagents.startActivation` 创建 startup 插件旁支 L，再让 L 发出首个请求
- **THEN** 两种模式各自的 L 均有绑定标记与记录，并进入受管首次路由；`childRouting(L).scopeNote` 恰为“按官方工具 ALS 上下文、同父与 startup 绑定；不能区分同窗口插件旁支，旁支可能一并受管。”；不以有无 `subagent/catalog` 决定绑定

#### Scenario: provider 与父配置在绑定边界同步采样
- **GIVEN** 官方工具入口时父配置为 A/Ma/Ea，子会话 `agent/created` 前已变为 B/Mb/Eb
- **WHEN** 分别不传 provider、显式传入 provider X 创建受管子会话
- **THEN** 两份 parentSelection 均为 B/Mb/Eb；前者解析 P 与 explicit.provider 为 B，后者为 X；不存在 A/Mb/Eb 的混合快照

#### Scenario: 新初始记录缺少父快照被拒
- **GIVEN** 一条本次新写 recommended 初始记录不含 parentSelection
- **WHEN** 调用创建绑定记录的写入 API
- **THEN** 写入被拒，记录与 bound 标记都不存在；旧 applied 记录无 parentSelection 仍能读取并按原 route 恢复

#### Scenario: 受管子会话完整性问题仍拒绝
- **GIVEN** 受管子会话 C 有绑定标记，但其记录文件的 `parentId` 被改为其它会话
- **WHEN** C 发出请求
- **THEN** 请求被拒绝，模型请求与 Jev 请求数均为 0
