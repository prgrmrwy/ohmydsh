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
