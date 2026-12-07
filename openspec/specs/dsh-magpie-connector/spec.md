# dsh-magpie-connector Specification

## Purpose

把自托管的 Magpie 网关作为一个 LLM provider 接入 DeepSeek Harness：网关模型出现在选择器里，并能完成生成与工具往返；设置页按网关 provider 分组，只读展示账号和用量；模型可见性、默认 effort 和 Codex 速度在 DSH 侧配置。网关自身的管理（登录、代理、路由）不在插件范围内。

## Requirements

### Requirement: 插件身份与命名

插件的 package/npm 名、Cordis 插件 id 与设置目录 SHALL 统一为 `dsh-magpie-connector`。插件 SHALL 只注册**归属 route** `dsh-magpie-connector-<owner>`，每个网关归属一个（规则见「按网关归属注册 route」）；SHALL NOT 再注册 `dsh-magpie-connector` 这个 LLM route，也 SHALL NOT 提供任何旧 route 的兼容别名。此前保存在 `dsh-magpie-connector` 上的会话与默认选择不再可用，用户需在选择器中重选模型。

每条线路 SHALL 有 host 在创建时生成的随机 id：8 位小写十六进制（来自 `node:crypto` 的随机字节），创建时与现存线路去重；id 只保存在设置中、不在 UI 展示（UI 只显示由数组顺序派生的序号），且 SHALL NOT 从地址、key 或接入方式派生。排序、删除与宿主重启 SHALL NOT 改变剩余线路的 id。

凭据引用 SHALL 由线路 id 决定，而不是由当前序号决定：所有线路 SHALL 使用 `MAGPIE_LINE_<ID>_API_KEY`、`MAGPIE_LINE_<ID>_ACCESS_CLIENT_ID`、`MAGPIE_LINE_<ID>_ACCESS_CLIENT_SECRET`（`<ID>` 为线路 id 的大写形式）。排序、删除与宿主重启 SHALL NOT 改变剩余线路的凭据引用。插件 SHALL NOT 读取旧版固定引用 `MAGPIE_API_KEY`、`MAGPIE_ACCESS_CLIENT_ID`、`MAGPIE_ACCESS_CLIENT_SECRET`，也 SHALL NOT 读取未按线路声明的其它凭据引用。所有本插件 route SHALL 共用同一组线路、凭据与生效线路选择。

依赖真实 route id 的其它能力（AUTO 策略、出口守卫豁免列表、侧边栏品牌识别）如何适配归属 route，由各自的 capability 规定，不属于本 requirement。

#### Scenario: 只注册归属 route

- **GIVEN** 线路 `a1b2c3d4` 的 `MAGPIE_LINE_A1B2C3D4_API_KEY` 已配置，网关目录含 `owned_by` 为 `claude` 与 `codex` 的模型
- **WHEN** 插件启动并完成目录同步
- **THEN** DSH 的 provider 列表中本插件恰好注册 `dsh-magpie-connector-claude`、`dsh-magpie-connector-codex`，不含 `dsh-magpie-connector`；在任一 route 上生成都解析该线路的 key

#### Scenario: 旧 route 选择不再可用

- **GIVEN** 原版 DSH 0.2.0-rc.2 宿主，插件已同步出 `dsh-magpie-connector-codex`，一个会话保存的选择为 provider `dsh-magpie-connector`、model `codex/gpt-6.1-sol`
- **WHEN** 直接调用宿主 `ctx.llm.prepareCall({provider: "dsh-magpie-connector", model: "codex/gpt-6.1-sol"})`，并读取 `session/modelCatalog`
- **THEN** `prepareCall` 以 code `NO_ADAPTER` 拒绝；目录 `groups` 中没有 id 为 `dsh-magpie-connector` 的组；网关 mock 没有收到生成请求

#### Scenario: 凭据引用由稳定 id 绑定

- **GIVEN** 两条线路：id=`a1b2c3d4` 使用 `MAGPIE_LINE_A1B2C3D4_API_KEY`（值 K1），id=`9f0e7d6c` 使用 `MAGPIE_LINE_9F0E7D6C_API_KEY`（值 K2）
- **WHEN** 把 id=`9f0e7d6c` 的线路移到序号 1 并保存，然后分别通过探测 mock 使该线路/另一线路成为唯一可达线路并以之发起生成
- **THEN** 两条线路仍按各自的 id 读取原引用；两个请求的 `Authorization` 分别为 `Bearer K1` 与 `Bearer K2`，没有任何线路改用对方的 key 或旧版固定引用

### Requirement: 网关连接与凭据

插件 SHALL 支持 0–5 条「连接线路」（首次安装为空列表，添加后通常 1 条，最多 5 条；详见 `magpie-line-selection`）。每条线路是一套完整连接配置：带版本段的 `http(s)` API 根地址、该线路的 gateway key、接入方式（见「连接接入方式（AMD4）」）。线路按设置中的数组顺序排列，序号即自动选择优先级，详见 `magpie-line-selection`。所有线路预期指向同一个 Magpie 网关（这是使用假设，插件不机械校验，也不承诺支持多网关语义）。

网关地址 SHALL 是带版本段的 `http(s)` API 根（例如 `http://114.114.114.223:3425/v1`），末尾斜杠会被去掉。地址 SHALL NOT 包含 userinfo、query 或 fragment；已配置的非空地址之间 SHALL NOT 相同，否则拒绝。未完整配置的线路以空字符串地址表示，空地址不参与重复校验。

一条线路是「完整」的，当且仅当：地址非空、该线路 key 可解析、且若接入方式为 Cloudflare Access 则地址为 https 且两项 Access 凭据均可解析。至少一条线路完整时插件视为已配置；否则视为未配置：所有已注册的本插件归属 route 的模型目录都为空，在任一归属 route 上生成都以 `kind: error` 结束且 failure 消息包含 `MAGPIE_NOT_CONFIGURED`，不向任何网关地址发起请求。未完整的线路 SHALL NOT 参与自动选择。

持久化设置在加载时 SHALL 做整体校验：线路 id 必须匹配 `^[0-9a-f]{8}$` 且大小写折叠后不重复、线路数 ≤5、每条线路地址合法且非空地址唯一、`accessMode` 合法、pending 条目形状合法。任一条不满足时，插件 SHALL 把整份持久化连接配置视为空（视为未配置）：不向任何地址发起请求、不解析或发送任何线路凭据、不删除旧 settings 内容，并在设置响应标记需要重新配置。

key SHALL 通过 DSH credentials 服务按线路引用存取（引用规则见「插件身份与命名」）。每个操作开始时解析一次生效线路的 key 与该线路的 Access 凭据，同一操作的后续请求复用该值。一个操作指一次目录同步、一次卡片读取或刷新、一次生成（从 `prepareCall` 到流结束），或一次设置读取（设置读取只做线路选择并更新 `activeLineId`，不换代、不同步、不向网关发起 HTTP 请求）。

lines 元素的凭据字段语义 SHALL 为：省略 = 保持该线路现有值；`null` = 清除（仅限可写引用）；字符串 = 写入。整表提交、排序或编辑其它字段时省略凭据 SHALL NOT 清除或改动该线路凭据。

设置响应 SHALL 按线路返回每项凭据的 `configured` / `writable` 状态及其凭据引用名（`refs.key` / `refs.accessClientId` / `refs.accessClientSecret`，不含值）；删除线路时未能清除的凭据 SHALL 在顶层 `retainedCredentials: [{lineId, field}]` 中列出（不含明文，`field` 取 `key` / `accessClientId` / `accessClientSecret`，可包含已删除线路 id）。插件的任何 HTTP 响应、插件设置文件和日志 SHALL NOT 包含任何线路的 key 或 Access 明文，唯一例外是「复制线路 Key」要求定义的显式复制路由在成功时返回所请求线路的 key 明文；该例外 SHALL NOT 覆盖 Access 凭据，也 SHALL NOT 覆盖日志、设置文件或任何其它响应。网关返回的任何文本在进入插件的 HTTP 响应或日志之前 SHALL 先脱敏：把所有已配置线路的 key 与 Access 值原文替换为 `[redacted]`。这些文本包括卡片字段、错误原因和生成错误。key 或 Access 凭据来自启动环境（不可写）时，SHALL 拒绝通过插件覆盖或清除该引用。

删除线路 SHALL 移除该线路的设置；该线路可写的 key / Access 凭据 SHALL 一并清除；来自启动环境的凭据 SHALL 保留并在顶层 `retainedCredentials` 中列出。

#### Scenario: 保存 key 后不回显

- **GIVEN** credentials 服务可写，线路 `a1b2c3d4` 的 `MAGPIE_LINE_A1B2C3D4_API_KEY` 未配置
- **WHEN** 客户端为该线路提交 key `mk-test-123`，然后读取设置
- **THEN** 设置响应中该线路的 key 为 `{configured: true, writable: true}`；该响应体、插件设置文件和插件日志输出中都不出现 `mk-test-123`

#### Scenario: 网关反射的 key 被脱敏

- **GIVEN** 线路 1 的 key 为 `mk-1`，线路 2 的 key 为 `mk-2`；网关 mock 的卡片端点返回 `{data: [{provider: "codex", error: "invalid Bearer mk-1"}], debug: {authorization: "Bearer mk-2"}}`，`/v1/responses` 返回 401 且 body 同时含 `mk-1` 与 `mk-2`
- **WHEN** 读取卡片并基于生效线路发起一次生成
- **THEN** 卡片 HTTP 响应不含 `debug` 字段；卡片 `error` 为 `invalid Bearer [redacted]`；生成的 failure 消息、卡片响应和插件日志中都不出现 `mk-1` 或 `mk-2`

#### Scenario: 环境提供的 key 拒绝修改

- **GIVEN** credentials 服务对生效线路的 key 引用报告 `writable: false`
- **WHEN** 客户端提交新 key 或提交清除 key
- **THEN** 响应状态为 409，credentials 服务的 `set` / `unset` 都未被调用

#### Scenario: 非法设置输入被拒绝

- **GIVEN** 已保存线路 1 地址 `http://114.114.114.223:3425/v1` 与 key，线路 2 地址 `https://api.example.com/v1`
- **WHEN** 客户端分别提交：空串 key、含空白的 key、超过 512 字符的 key、线路地址 `ftp://host/v1`、地址 `http://u:p@host/v1`、地址 `http://host/v1?k=x`、与另一条线路相同的非空地址
- **THEN** 每次响应状态都为 400，credentials 服务未被调用，已保存的线路配置不变

#### Scenario: 未配置时不提供模型且不发请求

- **GIVEN** 没有任何完整线路；`knownOwners` 为 `["claude"]`，因此已注册 `dsh-magpie-connector-claude`
- **WHEN** DSH 列举 `dsh-magpie-connector-claude` 的模型，并以该 route 发起一次生成
- **THEN** 模型列表为空；生成以 `kind: error` 结束，消息包含 `MAGPIE_NOT_CONFIGURED`；所有网关 mock 收到的请求数都为 0

#### Scenario: 手改或损坏的持久设置被整体拒绝

- **GIVEN** settings 文件被手改成包含重复 id（或大写 id、6 条线路、重复非空地址、非法 pending 形状）之一，旧凭据引用仍在 credentials 中
- **WHEN** 插件启动、读取设置并列举模型
- **THEN** 设置响应中 `lines` 为空数组、`activeLineId` 为 null、模型目录为空；网关 mock 收到 0 个请求；旧 settings 文件字节不变，且响应与日志中不出现旧凭据明文

#### Scenario: 请求不混用线路凭据

- **GIVEN** 两条线路都完整，探测 mock 判定线路 1 不可达、线路 2 可达（生效线路为线路 2），线路 2 配置了 Access 凭据
- **WHEN** 基于线路 2 发起一次生成
- **THEN** 请求只发往线路 2 的地址，`Authorization` 使用线路 2 的 key，Access 头使用线路 2 的凭据，且请求中不出现线路 1 的任何凭据值

#### Scenario: 删除线路只清可写凭据

- **GIVEN** 线路 `a1b2c3d4` 完整；线路 `9f0e7d6c` 完整且其 key / Access 可写；线路 `0badf00d` 完整、key 与两项 Access 均来自启动环境（只读），线路 `9f0e7d6c` / `0badf00d` 接入方式为 cloudflare
- **WHEN** 删除线路 `9f0e7d6c` 与线路 `0badf00d`
- **THEN** `9f0e7d6c` 的 key / Access 引用被清除；`0badf00d` 的环境凭据未被 `unset`，设置响应顶层 `retainedCredentials` 恰含 `{lineId:"0badf00d", field:"key"}`、`{lineId:"0badf00d", field:"accessClientId"}`、`{lineId:"0badf00d", field:"accessClientSecret"}`；`a1b2c3d4` 的凭据与配置不变

#### Scenario: 整表重排不丢凭据

- **GIVEN** 两条线路 `a1b2c3d4`（key K1）与 `9f0e7d6c`（key K2，另有一组已保存的 Access 凭据）
- **WHEN** 客户端提交整表 lines 只交换两者顺序、省略全部凭据字段并保存
- **THEN** 两条线路的 key/Access 引用保持 configured 且值不变；随后分别生成时 `Authorization` 仍为 `Bearer K1` / `Bearer K2`，Access 凭据未被清除

### Requirement: 连接接入方式（AMD4）

设置页 SHALL 按线路持久化接入方式，每条线路只有「直连」和「Cloudflare Access」两项，默认「直连」，接入方式与线路一起保存。选择 Cloudflare Access 时，该线路地址 SHALL 为 https，且 SHALL 保存完整的 Access Client ID / Secret 两项；只配置一项、凭据含非法 header 字符、或该线路地址不是 https 时 SHALL 以 400 拒绝保存且不写入任何凭据。从 Cloudflare Access 切回直连并保存 SHALL 在同一次设置写入中清除该线路的两项 Access 凭据。任一 Access 凭据来自启动环境时，该线路的接入方式 SHALL 只读。

直连线路 SHALL NOT 携带任何 Access 请求头；Access 凭据只允许发往启用 Cloudflare Access 且地址为 https 的线路。Cloudflare Access 线路的两项凭据不可解析（被外部清除或部分缺失）时，该线路 SHALL 视为未完整、不参与自动选择，并在设置页标注缺凭据。来自启动环境的凭据只要可解析即视为完整，仅限制写入。插件 SHALL NOT 自动降级为直连。

#### Scenario: 默认直连，选择 Cloudflare Access 后才出现令牌输入（AMD4）

- **GIVEN** 新线路还没有保存 Access 凭据
- **WHEN** 打开该线路卡片，把接入方式切到 Cloudflare Access 并填写两项后保存
- **THEN** 打开时接入方式为「直连」、页面只有 key 一个密码输入；切换后出现两项输入；保存后该线路接入方式为 cloudflare，且只有该线路的两项 Access 引用被写入（key 引用未被写入）

#### Scenario: 切回直连并保存即清除 Access 凭据（AMD4）

- **GIVEN** 该线路两项 Access 凭据均已保存且可写
- **WHEN** 把接入方式切到「直连」并保存
- **THEN** 页面提示保存后将清除该线路的 Access 凭据；保存后该线路两项 Access 凭据被清除，其它线路不受影响

#### Scenario: Access 线路必须是 https

- **GIVEN** 一条地址为 `http://114.114.114.223:3425/v1` 的线路
- **WHEN** 客户端为该线路提交 Cloudflare Access 接入方式与两项凭据
- **THEN** 响应状态为 400，credentials 服务未被调用，该线路保持原接入方式

#### Scenario: Access 凭据缺失时线路未完整

- **GIVEN** 一条 https 线路接入方式为 cloudflare 但两项 Access 凭据被外部清除，同时另有一条完整线路
- **WHEN** 读取设置并发起操作
- **THEN** 该线路在设置响应中标记为未配置 Access / 未完整且不参与自动选择；插件不把它当直连使用，也不向该线路发送任何不带 Access 的请求

#### Scenario: 环境 Access 线路完整可用但只读

- **GIVEN** 一条 https 线路接入方式为 cloudflare，两项 Access 均来自启动环境（可解析、不可写）
- **WHEN** 以该线路为生效线路发起一次生成，并尝试在设置中保存新的 Access 值
- **THEN** 该线路被视为完整并参与自动选择，请求携带该环境 Access 头；设置写入返回 409 且 Access 引用未被修改

#### Scenario: 直连线路提交 Access 值被拒绝

- **GIVEN** 线路 1 接入方式为 direct
- **WHEN** 客户端提交非空 `accessClientId` / `accessClientSecret`
- **THEN** 响应状态为 400，credentials 服务未被调用，线路 1 配置不变

#### Scenario: 环境 Access 使接入方式只读

- **GIVEN** 线路 1 的 Access 两项来自启动环境
- **WHEN** 客户端尝试把线路 1 的接入方式改为 direct 或重新选择 cloudflare
- **THEN** 响应状态为 409，线路 1 接入方式不变，credentials 服务未被调用

### Requirement: 连接身份与代际隔离

插件 SHALL 把「当前生效线路的身份」作为连接身份：生效线路的稳定 id、地址、接入方式，以及该线路 key 与 Access 凭据的指纹。线路集合、顺序与选择结果属于选择配置，单独变化 SHALL NOT 构成身份变化。插件 SHALL 为每个身份维护一个代际。

身份变化（须换代）的来源：
- 生效线路的连接配置变化：地址、接入方式、该线路 key 或 Access 凭据被保存或从外部改变；
- 收到任一凭据引用的 `credentials/reference-updated` 事件或新操作时解析出的凭据与当前代不同，且该引用映射到当前生效线路。

上述身份变化时，插件 SHALL 先换代再开始新操作：立即使上一代目录、卡片和同步状态对外不可见；不得用上一代数据回退；中止上一代发起的目录/卡片请求；丢弃上一代发起、之后才返回的目录、卡片或刷新响应；换代后立即为新身份同步目录。

生效线路变化（自动选择切换、删除生效线路、排序导致生效线路改变）不是配置编辑，插件 SHALL 按线路切换处理：使上一线路未完成的目录/卡片结果失效（不得提交）；把上一代的目录作为新代的初始缓存保留（模型列表不得变空或闪断，这是「不得回退」的唯一显式例外）；清空上一线路的卡片状态；以新线路重新同步目录，成功时原子替换目录，失败时保留初始缓存并记录 `lastSyncError`，且 `lastSyncAt` 保持上一线路最后成功时间。继承的目录只用于选择器/设置页展示与真实请求的模型 id 解析，SHALL NOT 被标记为同步成功；插件 SHALL 发布一次适配器更新让已打开的选择器继续可用。

非生效线路的变化（编辑、增删、排序但生效线路不变、其凭据被外部改变）SHALL NOT 换代、SHALL NOT 清空目录或卡片、SHALL NOT 触发目录同步，只更新设置。外部凭据事件 SHALL 按「引用 → 线路 id」映射判断：仅当映射到生效线路时按身份变化处理，否则按非生效变化处理；映射不到任何现存线路的引用事件 SHALL 被忽略。

每次生成是一个操作：`prepareCall` SHALL 捕获当时生效线路的地址、该线路 key、该线路 Access 凭据和模型能力，后续 `stream` SHALL 只使用捕获值，不重新解析凭据、不重新读取地址。线路切换或换代 SHALL NOT 中止已准备或正在进行的生成，它们按捕获值跑完；插件 SHALL NOT 为生成请求换线或重放。只有 DSH 传入的 `options.signal` 或插件 dispose 能中止生成。换代之后准备的调用 SHALL 使用新身份。

插件 SHALL NOT 把目录持久化到磁盘：上一次成功的目录只在当前代的内存中保留。

#### Scenario: 换地址后不显示旧目录

- **GIVEN** 生效线路 1 的网关 A 同步成功，有 13 个模型；网关 B 对 `/models` 返回 503
- **WHEN** 客户端把线路 1 的地址改为 B
- **THEN** DSH 列举每个已注册本插件 route 的模型都得到空列表，设置响应中 `lastSyncError` 非空；之后的生成请求只发往 B，不发往 A

#### Scenario: 换 key 后不显示旧卡片

- **GIVEN** 用生效线路 1 的 key K1 读到 3 张卡片；同一线路对 key K2 的卡片请求返回 403
- **WHEN** 客户端把该线路 key 换成 K2，然后读取卡片
- **THEN** 卡片区状态为 `forbidden`，响应中不含任何 K1 时期的卡片

#### Scenario: 旧代晚到的响应被丢弃

- **GIVEN** 生效线路对网关 A 的目录同步已发出但尚未返回
- **WHEN** 客户端把线路地址改为 B，B 同步成功并返回 2 个模型，随后 A 的响应才返回 13 个模型
- **THEN** DSH 列举到的模型恰为 B 的 2 个

#### Scenario: 已准备的调用按捕获值跑完

- **GIVEN** 用生效线路 1 与 key K1 对 `codex/gpt-6.1-sol` 完成了 `prepareCall`
- **WHEN** 客户端把线路 1 地址改为 B、key 改为 K2，然后调用该已准备对象的 `stream`；之后再准备并发起一次新的生成
- **THEN** 第一次请求发往 A，带 `Authorization: Bearer K1`，并以 `stop` 正常结束；第二次请求发往 B，带 K2

#### Scenario: 进行中的生成不被换代中止

- **GIVEN** 一次发往生效线路 1 网关 A 的生成正在输出文本
- **WHEN** 客户端把线路 1 地址改为 B
- **THEN** 该生成继续输出，直到网关 mock 发出完成事件并以 `stop` 结束；B 收到一次 `GET /v1/models`

#### Scenario: 外部改 key 触发换代

- **GIVEN** 用生效线路 1 的 K1 已同步目录并读到 3 张卡片；网关对 K2 的卡片请求返回 403
- **WHEN** 该线路在插件之外把 key 改为 K2，并发出 `credentials/reference-updated`；随后读取卡片
- **THEN** 插件换代并用 K2 发起一次 `GET /v1/models`；卡片响应状态为 `forbidden`，不含 K1 时期的任何卡片

#### Scenario: 未收到事件时新操作发现 key 变化

- **GIVEN** 用生效线路 1 的 K1 已同步目录；受控的 credentials mock 随后对 `resolve` 返回 K2，且没有发出事件
- **WHEN** 发起一次卡片读取
- **THEN** 插件在发出该卡片请求之前完成换代；卡片请求带 K2，结果提交到新代

#### Scenario: 自动切线路保留目录并清空卡片

- **GIVEN** 生效线路 1 已同步 13 个模型并读到 3 张卡片；随后线路 1 不可达、线路 2 可达
- **WHEN** 触发一次操作
- **THEN** 模型列表仍为 13 个（不清空、不闪断），卡片状态被清空；插件向线路 2 发起 `GET /v1/models`，成功后以线路 2 的结果替换目录

#### Scenario: 编辑非生效线路不换目录

- **GIVEN** 生效线路为线路 1，已有目录与卡片
- **WHEN** 客户端保存线路 2 的地址或 key（线路 1 不变）
- **THEN** 当前目录与卡片保持可见，生效线路仍为线路 1，插件不因这次写入清空目录或发起新的目录同步

#### Scenario: 删除生效线路后换线路并保留目录

- **GIVEN** 生效线路为线路 1，线路 2 完整且可达
- **WHEN** 客户端删除线路 1
- **THEN** 生效线路变为线路 2；线路 1 的卡片被清空，目录作为初始缓存保留并在线路 2 同步成功后替换，目录不闪空

#### Scenario: 非生效线路外部凭据变化不换代

- **GIVEN** 生效线路为线路 `a1b2c3d4`；线路 `9f0e7d6c` 的 key 来自 `MAGPIE_LINE_9F0E7D6C_API_KEY`
- **WHEN** 线路 `9f0e7d6c` 的 key 在插件之外被改变并发出 `credentials/reference-updated`
- **THEN** 插件不换代、不清空目录或卡片、不触发目录同步；后续以线路 `a1b2c3d4` 发起的生成不受影响

#### Scenario: 随机 id 生效线路的外部凭据事件触发换代

- **GIVEN** 生效线路为 id=`9f0e7d6c` 的线路，其 key 为 K1（来自 `MAGPIE_LINE_9F0E7D6C_API_KEY`）
- **WHEN** 该引用在插件之外被改为 K2 并发出 `credentials/reference-updated`
- **THEN** 插件换代，以 K2 发起一次 `GET /v1/models`，旧卡状态清空且 K1 时期的目录不再对外可见

#### Scenario: 切换后同步失败保留继承目录

- **GIVEN** 生效线路从线路 1 切换到线路 2，线路 2 的 `/v1/models` 返回 503，线路 1 目录有 13 个模型
- **WHEN** 切换后的目录同步失败
- **THEN** 模型列表仍为 13 个继承模型、`lastSyncAt` 仍是线路 1 的成功时间、`lastSyncError` 非空；基于该目录发起生成时请求真实发往线路 2 并按其结果成功或失败

### Requirement: 目录同步与发布

插件 SHALL 在以下时机从网关 `GET /models` 同步目录：插件启动且已配置时、连接身份变化时、生效线路切换后（见「连接身份与代际隔离」）、用户在设置页点「刷新模型列表」时。插件 SHALL NOT 做定时后台目录轮询。每次同步 SHALL 有超时（15 秒），超时视为 `unreachable` 失败。同一代内同一时刻 SHALL 最多只有一个目录同步在进行：进行中又被触发时，复用进行中的那一次，不另发请求。

同步失败时，设置响应 SHALL 给出 `lastSyncError` 和错误分类：`unauthorized`（401）、`forbidden`（403）、`http`（其它非 2xx，附状态码）、`unreachable`（网络错误或超时）。同时 SHALL 保留当前代已有的目录，SHALL NOT 用空目录替换。生效线路切换后的第一次同步成功前，目录以继承缓存展示（见「连接身份与代际隔离」），继承缓存 SHALL NOT 计为一次成功同步。

目录、可见性或默认 effort 任一项生效变化后，插件 SHALL 通过 adapter 注册句柄的 `replace` 发布更新，使 DSH 发出 `llm/adapters-updated`。这样已打开的官方模型选择器无需重启或刷新页面就能拿到新状态。DSH 0.2.1 起宿主 SHALL 自行包含 `llm/adapters-updated` 监听器的异常（只记录告警、不让监听器否决提交）；插件按提交结果处理，SHALL NOT 把这类监听器异常当成注册失败。

设置写入带 `resync: true` 时 SHALL 在提交后强制同步一次（即使生效线路未变）；仅提交 `{resync:true}` 亦合法。

#### Scenario: 保存地址后自动同步并发布

- **GIVEN** 已配置 key，网关 mock 对 `/models` 返回 13 个模型，DSH 侧有一个 `llm/adapters-updated` 监听器
- **WHEN** 客户端保存地址
- **THEN** 网关 mock 收到 1 次 `GET /v1/models`；监听器至少收到一次事件；随后列举到 13 个模型

#### Scenario: 同步失败保留当前代目录

- **GIVEN** 当前代已有 13 个模型，网关随后返回 503
- **WHEN** 用户点「刷新模型列表」
- **THEN** 仍列举到那 13 个模型；设置响应 `lastSyncError` 非空、分类为 `http`，`lastSyncAt` 保持上次成功时间

#### Scenario: 同代重复触发只发一次请求

- **GIVEN** 一次目录同步已发出、尚未返回
- **WHEN** 两个设置页先后点击「刷新模型列表」
- **THEN** 网关 mock 只收到 1 次 `GET /v1/models`；三个调用方得到同一个结果

#### Scenario: 同步超时

- **GIVEN** 网关 mock 对 `/models` 不响应，测试使用虚拟时钟
- **WHEN** 用户点「刷新模型列表」，然后时钟前进 15 秒
- **THEN** 同步结束，错误分类为 `unreachable`；当前代已有的目录保持不变

#### Scenario: key 无效的分类

- **GIVEN** 网关 mock 对 `/models` 返回 401
- **WHEN** 用户点「刷新模型列表」
- **THEN** 设置响应中错误分类为 `unauthorized`

### Requirement: 模型目录字段映射
插件 SHALL 按以下规则把网关 `GET /models` 的条目映射为模型；每个模型归入哪个归属 route 见「按网关归属注册 route」，对外返回的模型信息的 `provider` 规则见同一 requirement：
- 模型 id 保持网关返回值原样；
- 显示名取 `display_name`，缺失或为空时取 id；
- effort 档位取 `reasoning_levels`，保持网关给出的顺序和取值；
- 网关给了正安全整数的 `context_window` 时作为上下文窗口下发给 DSH；
- 网关给了正安全整数的 `max_output_tokens` 时作为该模型的**最大输出能力**保留；DSH 的 `defaultMaxTokens` 取「默认请求输出预算」规则的结果，而不是直接取最大输出能力；
- `context_window`、`max_output_tokens` 不是正安全整数时（0、负数、小数、字符串、超出安全整数）视为缺失；
- 仅当 `modalities.input` 包含 `image` 时声明可收图；
- 缺 `id` 的条目丢弃，不影响其它条目。

#### Scenario: 字段映射
- **GIVEN** 网关返回以下 3 个模型：
  - `{id: "claude/claude-haiku-5-5", display_name: "Claude Haiku 5.5", reasoning_levels: ["low","high"], modalities: {input: ["text","image"]}, context_window: 1000000, max_output_tokens: 100}`
  - `{id: "opencode-go/kimi-k3", reasoning_levels: ["max"]}`
  - `{id: "deepseek/deepseek-v4-pro", display_name: "", modalities: {input: ["text"]}}`
- **WHEN** DSH 列举并解析这三个模型
- **THEN** 三者的 `name` 依次为 `Claude Haiku 5.5`、`opencode-go/kimi-k3`、`deepseek/deepseek-v4-pro`；第一个的 effort id 恰为 `["low","high"]`、上下文窗口为 1000000、`defaultMaxTokens` 为 100、声明图片输入；第二个的 effort id 恰为 `["max"]`；第三个不声明图片输入

#### Scenario: 畸形条目被丢弃
- **GIVEN** 网关返回的 `data` 中一个条目缺 `id`，另有 2 个合法条目
- **WHEN** 目录同步
- **THEN** 目录恰含 2 个模型，同步状态为成功

#### Scenario: 非法容量值视为缺失
- **GIVEN** 网关返回 5 个模型，id 依次为 `m0`…`m4`，`context_window` 与 `max_output_tokens` 依次同时取 `0`、`-1`、`2.5`、`"1000"`、`9007199254740992`
- **WHEN** 目录映射
- **THEN** 5 个模型都存在，且都不含 `context` 与 `defaultMaxTokens`

### Requirement: 生成
插件 SHALL 把 DSH 的一次生成请求转发到网关，并把响应转换为 DSH 流。

**选择线协议**：模型的 `native_endpoints` 含 `/v1/responses` 时，用 `POST /responses`；`native_endpoints` 为空、缺失或只含其它端点时，用 `POST /chat/completions`。

**不支持 stop**：Magpie 无法对所有上游保证 stop 序列生效。例如 Codex 请求即使走 Chat，网关也会再转成不带 stop 的 Responses。因此请求带非空 `stop` 时，SHALL 在发请求前以 `kind: error` 结束，failure 消息包含 `MAGPIE_STOP_UNSUPPORTED`。

**请求内容**：
- SHALL 包含 DSH 给出的 system、messages（含工具结果）、工具 schema 和 `maxTokens`。输出上限字段：Responses 用 `max_output_tokens`，Chat 用 `max_completion_tokens`。开头的 system 内容 SHALL 作为第一条 `system` 或 `developer` 角色的消息发送（Responses 放在 `input` 里，Chat 放在 `messages` 里），或者放进 Responses 的 `instructions` 字段。Magpie 对这几种位置一视同仁，都并入 system（`chat.go:102`、`responses.go:361`）。system 内容 SHALL NOT 改写成 user 消息；
- 所选 effort 写入对应线协议的推理字段：Responses 写 `reasoning.effort`，Chat 写 `reasoning_effort`，值都取网关的档位 id 原文，显式选择的 `none` 也原样写入。未选 effort 时，两种协议都 SHALL NOT 写推理字段，包括不得由底层库自动补上 `none`，因为 Magpie 收到 `none` 会关闭推理；
- 图片：只对声明可收图的模型发送。插件通过 DSH 附件服务读取图片字节，编码为 data URL 后放入线协议的图片内容：Chat 为 `{type: "image_url", image_url: {url: <dataURL>}}`，Responses 为 `{type: "input_image", image_url: <dataURL>}`。附件读取失败，或向不可收图的模型发送图片，SHALL 在发请求前以 `kind: error` 失败。被 DSH 标记为 `offloaded` 的图片按 DSH 给出的占位文本发送；
- SHALL 带 DSH 要求的 `attributionHeaders()`；
- 每次请求都带 `Authorization: Bearer <key>`。

**输出**：SHALL 输出 DSH 流块，包括文本、推理、工具调用；工具参数为原始 JSON 字符串。SHALL 在终止块之前输出 usage。usage 中 `inputTokens` 只计未缓存的输入，按 `max(总输入 - 缓存读取 - 缓存写入, 0)` 计算。总输入取 Responses 的 `input_tokens` 或 Chat 的 `prompt_tokens`；缓存读取和缓存写入取 `input_tokens_details`/`prompt_tokens_details` 中的 `cached_tokens` 和 `cache_write_tokens`，分别计入 `cacheReadTokens` 和 `cacheWriteTokens`。网关没有给出缓存详情时，缓存视为 0，不推断缓存量。`totalTokens` 由插件推导：未缓存输入（`inputTokens`）大于 0 时，`totalTokens = inputTokens + cacheReadTokens + cacheWriteTokens + outputTokens`；未缓存输入为 0 时省略 `totalTokens`。未缓存输入为 0 有三种来源：网关没给完整输入、完整输入小于缓存读写之和（计数不一致），或者恰好全部命中缓存。前两种必须省略；第三种是保守省略，因为插件无法与前两种区分。网关自带的 `total_tokens` 和底层库的默认值都不直接采用，因为 Magpie 透传同协议上游时，可能不带 total，或者 total 与分项对不上。缓存字段只在值大于 0 时输出。终止原因按以下规则映射：
- 正常结束 → `stop`；
- 工具调用 → `tool-calls`；
- 达到输出上限 → `max-tokens`；
- 流在终止事件之前中断 → `error`，不得当作 `stop`；
- 流中出现错误事件 → `error`，即使之后还收到 `[DONE]` 或完成事件。错误事件包括 Chat 的 SSE `error` 对象、Responses 的 `error` 事件，以及 Responses 的 `response.failed`（不论是否带 error 对象）。

**取消与超时**：SHALL 响应 `options.signal` 并以 `aborted` 结束；超时见「流式空闲超时（AMD4）」。

#### Scenario: 两种协议的文本生成与 effort
- **GIVEN** Responses 模型 `codex/gpt-6.1-sol`（`native_endpoints` 含 `/v1/responses`）和 Chat 模型 `deepseek/deepseek-flash`；两个网关 mock 都返回文本 `hi`、usage、完成
- **WHEN** 以 effort `high` 对两个模型各发起一次生成
- **THEN**
  - Responses mock 收到 `POST /v1/responses`，请求体 `reasoning.effort` 为 `high`；
  - Chat mock 收到 `POST /v1/chat/completions`，请求体 `reasoning_effort` 为 `high`；
  - 两次请求都带 attribution 头；
  - 两次的流都依次包含文本 `hi`、一个 usage 块，finish 原因为 `stop`。

#### Scenario: Responses 工具往返
- **GIVEN** 模型 `codex/gpt-6.1-sol`；网关 mock 第一次返回 `function_call`（`call_id: "c1"`，名称 `read_file`，参数 `{"path":"a"}`），第二次返回文本 `done`
- **WHEN** DSH 发起生成，得到工具调用后，把工具结果 `ok` 追加进 messages 再次生成
- **THEN**
  - 第一次流的工具块参数原样为 `{"path":"a"}`，finish 原因为 `tool-calls`；
  - 第二次 `POST /v1/responses` 请求体的 `input` 依次含 `{type: "function_call", call_id: "c1", name: "read_file"}` 和 `{type: "function_call_output", call_id: "c1", output: "ok"}`；
  - 第二次流输出 `done`，finish 原因为 `stop`。

#### Scenario: Chat 工具往返
- **GIVEN** 模型 `claude/claude-opus-5-5` 的 `native_endpoints` 为空；网关 mock 第一次返回工具调用 `read_file` 与参数 `{"path":"a"}`，第二次返回文本 `done`
- **WHEN** DSH 发起生成，得到工具调用后，把工具结果追加进 messages 再次生成
- **THEN** 两次请求都发往 `POST /v1/chat/completions`；第一次流的工具块参数原样为 `{"path":"a"}`，finish 原因为 `tool-calls`；第二次请求体包含该工具结果，流输出 `done`，finish 原因为 `stop`

#### Scenario: 请求体与 usage 映射（两种协议）
- **GIVEN** 一次生成：system 为 `S`，一条 user 消息 `U`，一个工具 schema `t`，`maxTokens` 为 100，effort 为 `none`；网关 mock 返回的 usage 为 prompt/input 1000、其中缓存读取 600、缓存写入 50、输出 20
- **WHEN** 分别对 Responses 模型 `codex/gpt-6.1-sol` 和 Chat 模型 `deepseek/deepseek-flash` 各发起一次
- **THEN**
  - Responses 请求体：`input` 的第一项是角色为 `system` 或 `developer`、内容为 `S` 的消息（或者 `instructions` 为 `S`），`input` 含 `U`，`tools` 含 `t`，`max_output_tokens` 为 100，`reasoning.effort` 为 `none`；
  - Chat 请求体：`messages[0]` 的角色为 `system` 或 `developer`、内容为 `S`，没有任何 `role: "user"` 的消息含有 `S`，`tools` 含 `t`，`max_completion_tokens` 为 100，且没有 `maxTokens` 键；`reasoning_effort` 为 `none`；
  - 两次的 usage 块都恰为 `{inputTokens: 350, cacheReadTokens: 600, cacheWriteTokens: 50, outputTokens: 20, totalTokens: 1020}`。

#### Scenario: 缺缓存详情、缺 total 与不一致计数
- **GIVEN** 网关 mock 依次返回四种 usage：(a) 总输入 1000、输出 20，没有缓存详情和 `total_tokens`；(b) Responses 透传上游的 `{input_tokens: 9, output_tokens: 2}`，没有 `total_tokens`；(c) 总输入 100、缓存读取 600、输出 20、`total_tokens` 120；(d) 只有输出 20，没有完整输入（Responses 为 `{output_tokens: 20}`，Chat 为 `{completion_tokens: 20}`）
- **WHEN** 各发起一次生成
- **THEN** (a) usage 恰为 `{inputTokens: 1000, outputTokens: 20, totalTokens: 1020}`；(b) 为 `{inputTokens: 9, outputTokens: 2, totalTokens: 11}`，`totalTokens` 不为 0；(c) `inputTokens` 为 0，不含 `totalTokens` 键；(d) 两种协议的 usage 都不含 `totalTokens` 键

#### Scenario: 未选 effort 时不写推理字段
- **GIVEN** Responses 模型 `codex/gpt-6.1-sol` 与 Chat 模型 `deepseek/deepseek-flash` 都有非空 `reasoning_levels`
- **WHEN** 不指定 effort，对两个模型各发起一次生成
- **THEN** Responses 请求体不含 `reasoning` 键，Chat 请求体不含 `reasoning_effort` 键

#### Scenario: 带 stop 的请求被拒绝
- **GIVEN** 模型分别为 `codex/gpt-6.1-sol` 和 `deepseek/deepseek-flash`
- **WHEN** 以 `stop: ["END"]` 各发起一次生成
- **THEN** 两次都以 `kind: error` 结束，消息包含 `MAGPIE_STOP_UNSUPPORTED`；网关 mock 收到的请求数为 0

#### Scenario: 两种协议发送图片
- **GIVEN** Chat 模型 `claude/claude-haiku-5-5` 与 Responses 模型 `codex/gpt-6.1-sol` 都声明图片输入；附件服务对某附件返回 PNG 字节 B
- **WHEN** 对两个模型各发起一次 user 消息含该图片的生成
- **THEN** Chat 请求体中该消息含 `{type: "image_url", image_url: {url: D}}`，Responses 请求体中含 `{type: "input_image", image_url: D}`；两处的 D 都以 `data:image/png;base64,` 开头，解码后等于 B

#### Scenario: 附件读取失败
- **GIVEN** 模型声明图片输入，附件服务读取该附件时抛错
- **WHEN** 发起含该图片的生成
- **THEN** 以 `kind: error` 结束，网关 mock 收到的请求数为 0

#### Scenario: 流中错误事件不当成功
- **GIVEN** 两个网关 mock：
  - Chat 模型的 mock 先输出文本，再发 SSE `{"error": {...}}`，然后发 finish 与 `[DONE]`；
  - Responses 模型的 mock 先输出文本，再发 `response.failed`，其 `response` 不带 `error` 对象。
- **WHEN** 各发起一次生成
- **THEN** 两次的流都以 `finish` 原因 `error` 结束

#### Scenario: 截断不当成功
- **GIVEN** 网关 mock 输出部分文本后关闭连接，没有发终止事件
- **WHEN** 发起一次生成
- **THEN** 流以 `finish` 原因 `error` 结束；mock 只收到 1 次请求（没有自动重放）

#### Scenario: 达到输出上限
- **GIVEN** 网关 mock 的终止事件表示因长度截断
- **WHEN** 发起一次生成
- **THEN** finish 原因为 `max-tokens`

#### Scenario: 取消
- **GIVEN** 网关 mock 持续输出文本、不结束
- **WHEN** 生成开始后触发 `options.signal` 的 abort
- **THEN** 流以 `aborted` 结束，到网关的连接被关闭

#### Scenario: 向不可收图模型发图
- **GIVEN** 模型 `deepseek/deepseek-v4-pro` 不声明图片输入
- **WHEN** 发起包含图片的生成
- **THEN** 以 `kind: error` 结束，网关 mock 收到的请求数为 0

### Requirement: 流式空闲超时（AMD4）
对齐 dsh-plugin-subscriptions：生成只有一个 300 秒空闲看门狗，从调用 pi-ai 前启动。网关返回的任何数据（响应头、任意 SSE 事件、SSE comments/心跳）都 SHALL 重新计时。连续 300 秒没有任何数据时 SHALL 关闭连接并以 `error` 结束，failure code 为 `TIMEOUT`，消息包含 `MAGPIE_STREAM_TIMEOUT`。最终 block 后直接 done 的正常完成 SHALL 立即结束。插件 SHALL NOT 自行重发或重放请求，重试见「失败分类交给 DSH 重试（AMD4）」。

#### Scenario: 空闲超时（AMD4）
- **GIVEN** 测试使用虚拟时钟；mock A 接受连接后不发任何数据，mock B 发出一段非空文本 delta 后停止发送
- **WHEN** 对 A 从调用 pi-ai 前前进 300 秒，对 B 从最后一次收到数据前进 300 秒
- **THEN** 两次在 299.999 秒时均未结束，到 300 秒以 `error` 结束，failure code 为 `TIMEOUT`、消息含 `MAGPIE_STREAM_TIMEOUT`，连接被关闭，各自 mock 只收到 1 次请求

#### Scenario: 任何网关数据都续期（AMD4）
- **GIVEN** mock 在 t=200/400/600 秒分别发 `response.created`/`response.in_progress`，在 t=800 秒发 SSE comment，之后不再发送；另一 mock 在 t=250 秒才返回响应头
- **WHEN** 推进虚拟时钟
- **THEN** 前者在 t=1100 秒才以 `TIMEOUT` 关闭；后者在 t=550 秒才以 `TIMEOUT` 关闭；两者都只有 1 个 POST

#### Scenario: 空 block start 后长时间推理仍能完成（AMD4）
- **GIVEN** mock 在 t=0 发出空 reasoning、message 或 function_call item start
- **WHEN** 在 t=280 秒发送对应非空 delta、最终 block 与完成事件
- **THEN** 三次都正常结束（文本/推理为 stop，工具为 tool-calls），每次仅 1 个 POST

### Requirement: 失败分类交给 DSH 重试（AMD4）
适配器 SHALL 通过 `providerRetryPolicy` 声明与 dsh-plugin-subscriptions 相同的策略（normal、10 次、1s 起指数退避、上限 60s、±20% 抖动，可重试码为 dsh-llm 默认集合），并把生成失败归入 dsh-llm 标准 code：401/403 为 `AUTH`；429 为 `RATE_LIMIT`，有 `Retry-After` 时带 `providerRetryAfterMs`；上下文超限、额度用尽按 dsh-llm 判定；408/504 为 `TIMEOUT`；其它 5xx 为 `SERVER`；其它 4xx 为 `HTTP_<status>`；连接中断与流截断为 `TRANSPORT`；请求前可判定的插件错误保留原 code；无法识别的为 `MAGPIE_GENERATION_FAILED`。有 HTTP 响应时 SHALL 带 `status`。无内容的正常完成 SHALL 为 `EMPTY_RESPONSE`。用户取消为 `aborted`/`ABORTED`。消息先经脱敏。

#### Scenario: HTTP 失败只发一次并按状态分类
- **GIVEN** 网关 mock 对 `/v1/responses` 分别返回 429（`Retry-After: 7`）、503、504、401、400
- **WHEN** 各发起一次生成
- **THEN** 每次 mock 只收到 1 个请求；failure 依次为 `RATE_LIMIT`（`status: 429`、`providerRetryAfterMs: 7000`）、`SERVER`、`TIMEOUT`、`AUTH`、`HTTP_400`，且都带 `status`

#### Scenario: 连接中断可重试，未知失败不可重试
- **GIVEN** 流开始后 mock 的 body 以 `terminated` 出错；另一 mock 以无法识别的消息出错
- **WHEN** 各发起一次生成
- **THEN** 前者 failure code 为 `TRANSPORT`，后者为 `MAGPIE_GENERATION_FAILED`；均只有 1 个请求

#### Scenario: 空回复
- **GIVEN** mock 只发出 `response.completed`，没有任何输出项
- **WHEN** 发起一次生成
- **THEN** 以 `error` 结束，failure code 为 `EMPTY_RESPONSE`

### Requirement: 只读与传输边界

插件对 Magpie 的每个网络 hop（可达性探测、线路测速与线路检查除外，见下）SHALL 只落在当前生效线路地址的同一 origin 上，并且只使用以下方法和路径（相对该线路 API 根）：
- `GET /models`
- `POST /responses`
- `POST /chat/completions`
- `GET /magpie/quotas/cards`
- `POST /magpie/quotas/refresh`
- `POST /magpie/quotas/codex-reset`

带 query 的请求 SHALL 只有三种：`GET /models` 只允许 `kind`，且其值 SHALL 恰为 `image`；`POST /magpie/quotas/refresh` 只允许 `provider`、`user`；`POST /magpie/quotas/codex-reset` 只允许 `user`、`credit`，且 SHALL 同时带这两项。其它组合 SHALL 在发出前被拒绝。`POST /magpie/quotas/codex-reset` SHALL 只由「使用 Codex 重置卡」的确认消费发出，插件的其它路径 SHALL NOT 请求它。

插件 SHALL NOT 跟随 HTTP 重定向：收到 3xx 时以错误结束，不向重定向目标发送任何请求。插件 SHALL NOT 请求 Magpie GUI 的 `/api/*`，SHALL NOT 提供 Magpie 账号的登录、退出、添加或删除，SHALL NOT 修改 Magpie 配置。

Access 请求头 SHALL 只附加到启用 Cloudflare Access 且地址为 https 的生效线路。直连线路与任何明文 http 线路 SHALL NOT 携带 Access 头，也 SHALL NOT 因其它线路配置了 Access 而携带。相应线路的 gateway key 仍按线路使用 bearer 认证。

线路可达性探测与设置页线路测速是上述网络 hop 约束的两项例外：
- 可达性探测 MAY 连接任一参与自动选择的完整线路的 `host:port`（保持既有范围）；
- 设置页线路测速 MAY 连接任一已保存且地址可解析的线路的 `host:port`（不要求该线路完整、不要求参与自动选择）。
两项例外 SHALL NOT 发送 HTTP 请求、SHALL NOT 携带任何凭据，也不受 origin / 白名单 / 重定向规则约束。地址为空或不可解析的线路 SHALL NOT 被连接。

线路检查（见 `magpie-line-selection`）是上述 origin 约束的第三项例外，且只限于单次检查：它 MAY 向被检查线路经过校验的 API 根发送一次 `GET /models`，只使用该线路自己的 bearer key；仅当被检查线路启用 Cloudflare Access 且地址为 https 时附加该线路的 Access 头。它 SHALL NOT 请求其它路径或任何 `/api/*`、SHALL NOT 携带其它线路的凭据，也 SHALL NOT 因被检查线路不是生效线路而改变生效线路、触发目录同步或注册路由。不跟随重定向的规则对它同样适用：检查只向被检查线路发一次 `GET /models`，收到 3xx 后不再向重定向目标或其它路径发请求。

生图能力检测（见「生图能力检测」）是上述 origin 约束的第四项例外：它 MAY 向任一完整的直连线路经过校验的 API 根发送一次 `GET /models?kind=image`，只使用该线路自己的 bearer key。它 SHALL NOT 请求其它路径或任何 `/api/*`、SHALL NOT 携带其它线路的凭据或任何 Access 头、SHALL NOT 跟随重定向，也 SHALL NOT 改变生效线路、触发目录同步或注册路由。目录同步、生成与卡片读写 SHALL NOT 携带 `kind` query。

插件发往网关的请求 SHALL 使用插件自己的直连传输，不经过 DSH 按 `HTTP(S)_PROXY` 安装的全局代理 dispatcher。插件 SHALL NOT 提供插件级代理配置。

#### Scenario: 完整流程只触达白名单

- **GIVEN** 生效线路的网关 mock 记录收到的每个请求
- **WHEN** 依次执行：目录同步、一次生成、读取卡片、刷新一张卡片、刷新全部
- **THEN** 记录中的每个 `(method, path)` 都属于上述白名单前五项，没有 `codex-reset`，且没有以 `/api/` 开头的路径

#### Scenario: 重置端点的 query 受限

- **GIVEN** 生效线路可用
- **WHEN** 插件传输层被要求发送 `POST /magpie/quotas/codex-reset?user=a%40b.com`（缺 `credit`）、`POST /magpie/quotas/codex-reset?user=a%40b.com&credit=r1&provider=x`、`GET /magpie/quotas/codex-reset?user=a%40b.com&credit=r1`
- **THEN** 三个请求都在发出前被拒绝，网关 mock 收到 0 个请求

#### Scenario: 重定向不被跟随

- **GIVEN** 生效线路的网关 mock 对 `POST /v1/responses` 返回 307，分别指向另一 origin 的 mock 和同 origin 的 `/api/usage`
- **WHEN** 发起一次生成
- **THEN** 生成以 `kind: error` 结束；另一 origin 的 mock 收到 0 个请求，同 origin 的 `/api/usage` 收到 0 个请求

#### Scenario: 存在全局代理时仍直连

- **GIVEN** 进程的全局 fetch dispatcher 被替换为会记录请求的代理 mock，网关 mock 在本机端口监听
- **WHEN** 插件执行一次目录同步
- **THEN** 网关 mock 收到 `GET /v1/models`，代理 mock 收到的请求数为 0

#### Scenario: 多线路时只触达生效线路 origin

- **GIVEN** 两条线路指向不同 origin，生效线路为线路 2
- **WHEN** 同步目录、发起一次生成、读取卡片
- **THEN** 全部 HTTP 请求只落在线路 2 origin；线路 1 origin 收到 0 个请求

#### Scenario: 明文 http 线路不携带 Access 头

- **GIVEN** 生效线路是地址为 http 的直连线路，另一条 https 线路配置了 Cloudflare Access
- **WHEN** 向生效线路发起卡片读取与生成
- **THEN** 请求中不出现 `CF-Access-Client-Id` / `CF-Access-Client-Secret`，即使 Access 凭据已在另一条线路保存

#### Scenario: 探测只建 TCP 连接不发 HTTP

- **GIVEN** 两条完整线路、一条地址可解析但未配置 key 的线路，且探测与测速的连接被记录
- **WHEN** 自动选择触发一次可达性探测，然后在设置页完成一次线路测速
- **THEN** 只能观察到 TCP 连接尝试，没有任何 HTTP 请求，也没有 bearer 或 Access 头；测速连接覆盖那条未配置 key 但地址可解析的线路

#### Scenario: 空地址线路不被测速

- **GIVEN** 一条已保存但地址为空字符串的线路，以及一条地址指向已关闭端口的线路
- **WHEN** 设置页触发一次线路测速
- **THEN** 空地址线路没有产生任何连接；关闭端口的线路产生一次 TCP 连接尝试并以超时/不可达结束；没有任何 HTTP 请求或凭据头

#### Scenario: 线路检查只触达被检查线路的 /v1/models

- **GIVEN** 线路 1 是生效线路，线路 2 是未生效的已保存线路，两条线路指向不同 origin
- **WHEN** 对线路 2 发起一次线路检查
- **THEN** 线路 2 origin 只收到 1 个 `GET /v1/models` 并带线路 2 自己的 bearer；线路 1 origin 收到 0 个请求；没有任何 `/api/*` 请求；没有发生目录同步，生效线路仍为线路 1

#### Scenario: 检查直连草稿不携带 Access 头

- **GIVEN** 已保存线路 1 启用 Cloudflare Access；被检查的草稿是地址为 https 的直连线路
- **WHEN** 发起线路检查且草稿 key 有效
- **THEN** 该请求不出现 `CF-Access-Client-Id` / `CF-Access-Client-Secret`，只带草稿自己的 bearer

#### Scenario: models 的 kind query 受限

- **GIVEN** 生效线路可用
- **WHEN** 插件传输层被要求发送 `GET /models?kind=video`、`GET /models?kind=image&format=text`、`GET /models?kind=chat,image`、`POST /responses?kind=image`
- **THEN** 四个请求都在发出前被拒绝，网关 mock 收到 0 个请求；`GET /models?kind=image` 被放行

### Requirement: 按 provider 分组的模型可见性
设置页 SHALL 按网关模型的 `owned_by` 分组；没有 `owned_by` 的模型，取 id 中第一个 `/` 之前的部分作为分组。路由入口（设置响应中带 `routingKind` 的模型行，见「路由入口识别」）例外：它们 SHALL 只出现在键为 `routing` 的「路由组」分区，该分区排在所有 provider 分区之前；厂商分区不再包含路由入口。一个 provider 只剩路由入口、且没有该 provider 的用量卡片时，SHALL NOT 显示该 provider 的空分区；有用量卡片时照常显示该分区（只含卡片）。

「路由组」分区顶部 SHALL 说明路由组在 Magpie 中新建和编辑；每行显示可见性勾选框、名称、类型（自定义 / 自动，取自设置响应模型行的 `routingKind`）以及（有 `reasoning_levels` 时）默认 effort 下拉。插件 SHALL NOT 提供创建、编辑路由组或展示其成员的控件。

每个分区（含「路由组」）的可见性语义：
- 没有保存过选择：跟随网关模型列表，全部可见；
- 保存过选择（包括空列表）：只显示列表中的模型，之后新上架的模型默认隐藏。

保存过选择的分区 SHALL 提供「恢复跟随网关列表」，该操作只删除本分区自己的键。路由入口的可见性 SHALL 只由 `routing` 键决定，不受其 `owned_by` 对应键的白名单影响。

选择器 SHALL 只提供「网关目录 ∩ 可见集」中的模型。可见性是 DSH 侧本地偏好，SHALL NOT 回写网关。保存时只校验形状（键 → 字符串数组），不与当前目录比对。形状非法时 SHALL 以 400 拒绝。

#### Scenario: 未设置时跟随网关
- **GIVEN** `codex` 组未保存过可见性，网关新增 `codex/gpt-6-nova`
- **WHEN** 目录同步后列举模型
- **THEN** 列表包含 `codex/gpt-6-nova`

#### Scenario: 设置后严格按白名单与目录求交集
- **GIVEN** 以下状态同时成立：
  - `claude` 组保存了可见集 `[claude/claude-opus-5-5, claude/claude-haiku-5-5]`，其中 `claude/claude-haiku-5-5` 已不在网关目录中；
  - 网关新增了 `claude/claude-fable-5-2`；
  - `deepseek` 组保存了可见集 `[]`。
- **WHEN** 列举模型，并读取设置
- **THEN** `claude/` 前缀的模型恰为 `claude/claude-opus-5-5`；不含任何 `deepseek/` 前缀的模型；设置中 `claude/claude-fable-5-2` 为 `visible: false`；可见集记录仍保留 `claude/claude-haiku-5-5`

#### Scenario: 形状非法被拒绝
- **GIVEN** 已保存的可见性为 V
- **WHEN** 客户端提交 `{codex: "codex/gpt-6-luna"}`（值不是数组）
- **THEN** 响应状态为 400，已保存的可见性仍为 V

#### Scenario: 路由组只受 routing 键控制
- **GIVEN** 网关目录含 `{id:"group/ds", owned_by:"opencode-go"}`、`{id:"auto/glm-5", owned_by:"opencode-go"}` 与 `{id:"opencode-go/kimi-k3", owned_by:"opencode-go"}`；可见性保存了 `{"opencode-go": ["opencode-go/kimi-k3"]}`，没有 `routing` 键
- **WHEN** 列举模型并读取设置
- **THEN** `group/ds`、`auto/glm-5` 都可见；设置响应 `groups` 中 `provider: "routing"` 的组恰含这两个模型，其 `routingKind` 依次为 `custom`、`auto`；`opencode-go` 组恰含 `opencode-go/kimi-k3`

#### Scenario: 只有路由组时仍能恢复跟随网关
- **GIVEN** 网关目录只有 `group/solo`（无用量卡片）；用户取消再勾选 `group/solo`，保存了 `{"routing": ["group/solo"]}` 与 `{"claude": []}`
- **WHEN** 网关新增 `group/new`，渲染设置页，点击「路由组」分区的「恢复跟随网关列表」，再列举模型
- **THEN** 点击前 `group/new` 隐藏且分区显示「恢复跟随网关列表」；点击后 `visibleModels` 不含 `routing` 键而 `claude` 键不变，列举结果含 `group/solo` 与 `group/new`

#### Scenario: provider 只剩路由入口时不留空分区
- **GIVEN** 网关目录只有 `{id:"group/ds", owned_by:"opencode-go"}` 与 `{id:"claude/claude-fable-5-2", owned_by:"claude"}`，没有 `opencode-go` 的用量卡片
- **WHEN** 渲染设置页
- **THEN** 分区依次为「路由组」与 `claude`；没有 `data-provider="opencode-go"` 的分区

#### Scenario: provider 只剩路由入口但有用量卡片时保留分区
- **GIVEN** 网关目录只有 `{id:"group/ds", owned_by:"opencode-go"}`；用量卡片端点返回一张 `provider: "opencode-go"` 的卡片
- **WHEN** 渲染设置页
- **THEN** 存在 `data-provider="opencode-go"` 的分区，其中有该用量卡片而没有模型行；`group/ds` 只出现在「路由组」分区

#### Scenario: 路由组分区说明与无编辑控件
- **GIVEN** 网关目录含 `group/ds`
- **WHEN** 渲染设置页
- **THEN** 「路由组」分区含说明文本（中文界面为「在 Magpie 中新建和编辑路由组；这里决定是否在 DSH 显示及默认推理强度」）；该分区内的控件只有可见性勾选框、默认 effort 下拉与「恢复跟随网关列表」按钮

### Requirement: DSH 侧默认 effort
用户 SHALL 能为每个 `reasoning_levels` 非空的模型设置或清除一个默认 effort。默认 effort 保存在 DSH 侧，作为该模型的 `reasoning.defaultEffort` 下发给 DSH。

设置时，取值 SHALL 属于该模型当前的 `reasoning_levels`，否则以 400 拒绝。已保存的值因网关目录变化而不再属于当前档位时，SHALL NOT 下发，但存储中保留该值；网关恢复该档位后，SHALL 重新下发。没有设置默认值的模型，SHALL NOT 下发 `defaultEffort`。设置页的默认 effort 下拉在未设置时 SHALL 显示「默认：不指定」（英文 `Default: not set`），已设置时显示所选档位。路由入口与普通模型适用同一规则。

#### Scenario: 设置与清除
- **GIVEN** `codex/gpt-6.1-sol` 的 `reasoning_levels` 含 `high`
- **WHEN** 客户端把其默认 effort 设为 `high`，解析一次模型信息；然后清除，再解析一次
- **THEN** 第一次 `reasoning.defaultEffort` 为 `high`；第二次没有 `reasoning.defaultEffort`

#### Scenario: 拒绝非法档位
- **GIVEN** `opencode-go/kimi-k3` 的 `reasoning_levels` 为 `["max"]`
- **WHEN** 客户端把其默认 effort 设为 `low`
- **THEN** 响应状态为 400，已保存的默认值不变

#### Scenario: 档位失效时不下发，恢复后重新下发
- **GIVEN** 已保存 `codex/gpt-6-astra` 的默认值 `ultra`
- **WHEN** 网关目录中该模型的 `reasoning_levels` 先变为不含 `ultra`，之后又恢复含 `ultra`，每次变化后各解析一次
- **THEN** 第一次没有 `reasoning.defaultEffort`；第二次为 `ultra`

#### Scenario: 下拉文案与路由入口
- **GIVEN** `group/cheap-first` 的 `reasoning_levels` 为 `["low","high","max"]` 且未设置默认值；`claude/claude-fable-5-2` 的 `reasoning_levels` 为 `["low","high"]` 且设置了 `high`；界面语言为中文
- **WHEN** 渲染设置页，然后把 `group/cheap-first` 设为 `high` 并解析一次模型信息
- **THEN** 渲染时 `group/cheap-first` 的下拉显示「默认：不指定」，`claude/claude-fable-5-2` 的下拉显示 `high`；设置后 `group/cheap-first` 的 `reasoning.defaultEffort` 为 `high`

### Requirement: 只读用量卡片

设置页 SHALL 用 `GET /magpie/quotas/cards` 的结果，按卡片的 `provider` 归入对应分组展示。卡片的 provider 在模型目录中没有对应分组时，SHALL 单独成组显示，不得丢弃。同一 provider 下的多张卡片按 `user` 分别显示。

host SHALL 把网关卡片投影为固定字段集合，再返回给浏览器，未列出的字段 SHALL NOT 跨过设置 API；所有字符串字段先按「网关连接与凭据」的规则脱敏。每张卡片 SHALL 展示网关给出的以下字段：
- `name`、`user`、`plan`、`until`、`renew`、`balance`；
- 读取时间（`readAt`，没有时取 `asOf`；有 `asOf` 时标明这是旧读数）；
- `error`；
- 每个窗口的 `name` 与读数。窗口读数规则：`unlimited` 为真时显示「无限」；否则有 `display` 时显示 `display`；否则显示 `used` 百分比，有 `resetsAt` 时附上重置时间；
- `resets` 的重置卡区 SHALL 是一个折叠块（`<details>`）：摘要行显示标题「用量限制重置」和次数，展开后逐张列出持有的每张重置卡；
- 摘要行的次数：`byWindow` 为真时按窗口显示 `fiveHour`/`weekly` 的次数（如「5 小时 2 次 · 每周 1 次」），否则在 `count` 存在时显示「可用 {count} 次」；
- 展开后的每张重置卡：种类（该项 `window` 为 `fiveHour`/`weekly` 时显示对应窗口，否则显示「完整重置」）与到期时间；到期时间 SHALL 用 `<time dateTime>` 渲染，文案取自「{时间} 到期」；该项 `until` 缺失时 SHALL 显示「到期时间不可用」，不推断日期。

重置折叠块的版式 SHALL 与 `dsh-plugin-subscriptions` 一致：摘要行的展开箭头宽 12px，与标题间距 6px，展开时旋转 90°；展开区每张重置卡的左缘 SHALL 与摘要行标题文字的左缘对齐（缩进 = 箭头宽 + 间距）；每张重置卡一行，种类在左、到期时间右对齐。

`resets.each` 发给浏览器时 SHALL 只投影每项的 `until` 与 `window`，拒绝其它字段；网关给出的 `id` SHALL 只留在 host 内部，供「使用 Codex 重置卡」挑选，SHALL NOT 出现在任何设置 API 响应中。host MAY 在 `resets` 上附加布尔字段 `redeemable`，表示该卡片满足「使用 Codex 重置卡」的展示前提。`each` 为空而 `until` 存在时，SHALL 用该 `until` 作为唯一一张重置卡列出。

最早到期的那一张重置卡（按时间取 `each` 中最早者；没有 `each` 时取单独的 `until`）SHALL 附一个相对过期提示：未来时刻显示「N 天后过期」或不足 24 小时时「N 小时后过期」，已经过去的时刻显示「已过期」；时间字符串无法解析时不显示该提示。

除重置卡的到期时间按上文明确标注「到期时间不可用」外，网关没给的字段 SHALL 省略，不显示占位值或推断值。带 `error` 的卡片 SHALL 显示该错误，不得被隐藏。

插件设置页只在打开时读取一次卡片；用户手动刷新后，用刷新响应更新显示。插件 SHALL NOT 定时请求卡片或刷新端点。卡片中的字符串一律作为文本渲染。除「使用 Codex 重置卡」规定的那一个按钮外，重置卡区 SHALL NOT 提供其它使用/消费重置卡的控件。

网关返回空集合或读取失败时，连接面板 SHALL 显示空状态「Magpie 未返回可见用量」（失败时为失败原因）和「获取模型与用量」入口（见「用量入口与颜色（AMD4）」）。全量刷新之后仍然为空时，SHALL 追加提示：受限的 gateway key 无法让 Magpie 首次读取用量，需要 Magpie 管理员先在 Magpie 中读取一次，或者改用不受限的 key。插件 SHALL NOT 承诺「获取模型与用量」一定能产生卡片，也 SHALL NOT 建议扩大网关权限或共享范围。

#### Scenario: 渲染卡片字段
- **GIVEN** 卡片端点返回两张卡片：
  - claude：`{provider: "claude", plan: "max", windows: [{name: "7 days", used: 83, resetsAt: "2026-10-27T11:00:00+08:00"}, {name: "Chat", unlimited: true, display: "Unlimited"}]}`；
  - codex：`{provider: "codex", resets: {count: 1, until: "2026-11-06T23:30:34Z"}}`。
- **WHEN** 渲染设置页
- **THEN** `claude` 分组显示 `max`、`7 days 83%` 和对应的重置时间，`Chat` 窗口显示「无限」而不是 `0%`；`codex` 分组的重置折叠块摘要显示「可用 1 次」，展开区显示该过期时间；因为没有 `each[].id`，没有「使用…」按钮

#### Scenario: 逐张列出重置卡过期时间
- **GIVEN** codex 卡片带 `resets: {count: 3, until: "2026-11-06T23:30:34Z", each: [{until: "2026-11-06T23:30:34Z"}, {until: "2026-11-30T20:02:48Z"}]}`
- **WHEN** 渲染设置页
- **THEN** 重置区是折叠块，摘要显示「用量限制重置」「可用 3 次」；展开区逐项显示两个 `<time>`（`datetime` 分别为这两项），而不是只显示最早的 `until`

#### Scenario: 展开条目与标题对齐
- **GIVEN** codex 卡片带两张重置卡
- **WHEN** 渲染设置页并展开重置区
- **THEN** 摘要行箭头元素宽 12px、与标题间距 6px；展开区缩进为 18px

#### Scenario: 按窗口的次数
- **GIVEN** 卡片带 `resets: {byWindow: true, count: 0, fiveHour: 2, weekly: 1}`
- **WHEN** 渲染设置页
- **THEN** 摘要显示「5 小时 2 次」与「每周 1 次」，且不显示单一的总次数 `0`

#### Scenario: 相对过期提示
- **GIVEN** 卡片带 `resets: {count: 1, until: <渲染时刻 3 天后的 ISO 时间>}`
- **WHEN** 渲染设置页
- **THEN** 该重置项显示该过期时间，并附「3 天后过期」

#### Scenario: 缺失字段不伪造
- **GIVEN** codex 卡片带 `resets: {count: 2}`（没有 `until`），且没有 `plan`
- **WHEN** 渲染设置页
- **THEN** 摘要显示「可用 2 次」；渲染文本中不出现 `Invalid Date`、`undefined`、`null`，也没有计划行

#### Scenario: 缺失到期时间的重置卡
- **GIVEN** codex 卡片带 `resets: {count: 1, each: [{}]}`
- **WHEN** 渲染设置页
- **THEN** 展开区的该项显示「到期时间不可用」，且没有 `<time>` 元素

#### Scenario: 带错误的卡片仍显示
- **GIVEN** 卡片端点返回一张带 `error: "token expired"` 的 codex 卡片
- **WHEN** 渲染设置页
- **THEN** `codex` 分组中显示文本 `token expired`

#### Scenario: 无权读取用量
- **GIVEN** 卡片端点返回 403
- **WHEN** 读取设置
- **THEN** 卡片区状态为 `forbidden`；模型列表与生成不受影响

#### Scenario: 冷启动空集合
- **GIVEN** 卡片端点返回 `200 {data: []}`
- **WHEN** 渲染设置页
- **THEN** 连接面板显示「Magpie 未返回可见用量」和「获取模型与用量」按钮；插件没有自动发出任何刷新请求

#### Scenario: 卡片字符串按字面渲染
- **GIVEN** 卡片 `name` 为 `<img src=x onerror=alert(1)>`，`error` 为 `<script>x</script>`
- **WHEN** 渲染设置页
- **THEN** 两个字符串按字面出现在渲染文本中，DOM 中没有 `img` 或 `script` 元素，也没有内联事件属性

#### Scenario: 重置卡投影只保留固定字段
- **GIVEN** 网关卡片返回 `resets: {count: 2, until: "T", byWindow: true, fiveHour: 1, weekly: 1, each: [{until: "T1", window: "weekly", id: "r1", debug: "x"}], debug: "y"}`
- **WHEN** host 读取卡片
- **THEN** 返回给浏览器的 `resets` 只含 `count`、`until`、`byWindow`、`fiveHour`、`weekly`、`each` 与可选的 `redeemable`，`each` 的每项只含 `until` 与 `window`，响应中没有 `id`、`r1` 或 `debug`

### Requirement: Codex 重置卡的使用门槛

设置页 SHALL 只在满足展示前提的卡片上提供「使用…」按钮：`provider` 为 `codex`、有非空 `user`、`resets.byWindow` 不为真，且 host 最近一次读到的 `resets.each` 中至少一张带 `id`。按钮 SHALL 只出现在展开区最早到期的那一项上。

只有满足门槛才允许使用：周窗口（名为 `7 days`）的 `used` 为数字且 ≥ 80，`resetsAt` 晚于当前时刻，卡片没有 `error`，并且存在 `id` 不为空、`until` 缺失或晚于当前时刻的重置卡。浏览器 SHALL 按当前读数预判并禁用按钮、说明原因；host SHALL 在准备与消费两个阶段，都用刚对该 `provider`/`user` 执行 `POST /magpie/quotas/refresh` 得到的卡片独立重新校验，不信任浏览器。任一项无法证明时 SHALL NOT 提交。

#### Scenario: 周用量未达门槛
- **GIVEN** codex 卡片 `user: "u@example.com"`，`windows: [{name: "7 days", used: 49, resetsAt: <未来>}]`，`resets.each` 两张均带 `id`
- **WHEN** 渲染设置页并展开重置区；再直接向 host 提交准备请求
- **THEN** 只有最早到期那一项旁有「使用…」按钮，处于禁用态，提示含「80%」；准备请求被拒绝，网关 mock 没有收到 `codex-reset`

#### Scenario: 只在最早到期那张上显示按钮
- **GIVEN** codex 卡片周用量 85%，`resets.each` 三张，到期时间分别为 11-07、12-01、12-02（网关顺序打乱）
- **WHEN** 渲染设置页并展开重置区
- **THEN** 恰有 1 个「使用…」按钮，位于到期 11-07 的那一项，且可点击

#### Scenario: 没有 id 的旧网关
- **GIVEN** 网关卡片 `resets.each` 只有 `until`，没有 `id`
- **WHEN** 渲染设置页
- **THEN** 没有「使用…」按钮，`resets.redeemable` 不为真

### Requirement: 只使用最早到期的重置卡

host SHALL 从刚读到的卡片中选出可用重置卡里 `until` 最早的一张（`until` 缺失的排最后），把其 `id` 记入确认票据。浏览器 SHALL NOT 能指定或改变所用的重置卡；消费时票据记下的那张已不在可用列表中，SHALL 拒绝，SHALL NOT 改用其它重置卡。

#### Scenario: 所选重置卡已不在
- **GIVEN** 准备时选中 `r1`；消费前网关刷新返回的 `each` 中已没有 `r1`，只有 `r2`
- **WHEN** 用户确认消费
- **THEN** 请求被拒绝，提示该重置已不可用；网关 mock 没有收到 `codex-reset`，`r2` 未被使用

### Requirement: 重置卡的两段确认

使用重置卡 SHALL 经过准备与确认两段：
1. 准备：浏览器只提交 `{provider: "codex", user}`；host 校验门槛后返回 60 秒有效的一次性票据、周用量百分比和所选卡的到期时间，不返回 `id`。
2. 确认：对话框显示账号、周用量、到期时间与不可撤销警告；勾选「我理解将消耗一次额度」之前，确认按钮 SHALL 不可用。
3. 消费：浏览器提交票据；票据不存在、过期或已用过时 SHALL 拒绝并提示重新开始；无论成败，票据只能用一次。全部校验通过后，host 才发送 `POST /magpie/quotas/codex-reset?user=<user>&credit=<id>`。

#### Scenario: 完整两段确认并成功
- **GIVEN** 网关 mock：刷新返回周用量 85%、`each: [{id: "r1", until: 11-07}, {id: "r2", until: 12-01}]`；`codex-reset` 返回 `200 {code: "reset", windows: 2}`
- **WHEN** 用户点「使用…」，在对话框勾选确认并点「消耗一次重置」
- **THEN** 网关 mock 恰好收到 1 个 `POST /v1/magpie/quotas/codex-reset?user=u%40example.com&credit=r1`；勾选前确认按钮为禁用态；完成后显示成功并更新卡片；浏览器收到的任何响应中都没有 `r1`/`r2`

#### Scenario: 票据一次性且 60 秒过期
- **GIVEN** 准备成功拿到票据
- **WHEN** 用同一票据消费两次；或在 61 秒后才消费
- **THEN** 第二次与过期的消费都被拒绝并提示重新开始；网关 mock 至多收到 1 个 `codex-reset`

### Requirement: 同一时刻只允许一个重置

整个插件同一时刻 SHALL 最多存在一张有效票据和一个进行中的准备或消费。新的准备请求 SHALL 作废此前未用的票据；已有准备或消费在进行时，新的准备与消费请求 SHALL 被拒绝并提示已有重置正在进行。

#### Scenario: 不同账号也不能同时使用
- **GIVEN** 账号 A 的消费已提交、网关尚未返回
- **WHEN** 用户对账号 B 点「使用…」
- **THEN** 准备请求被拒绝并提示已有重置正在进行；A 返回前网关 mock 只收到 1 个 `codex-reset`

### Requirement: 重置结果判定与不确定锁定

host SHALL 按网关响应分类结果：
- 2xx 且 `code` 为 `reset`：成功，显示重置的窗口数，并用一次刷新响应更新卡片；`nothing_to_reset`（未消耗）、`no_credit`、`already_redeemed` 显示对应说明；未知 `code` 原样显示；
- 4xx（含权限不足、409 正在使用、入口白名单拒绝）：未消耗，显示脱敏后的网关错误；
- 网络错误、超时、5xx，或 2xx 但响应无法解析：结果不确定。host SHALL 把该账号锁定到插件 host 重启为止，期间对该账号的准备与消费一律拒绝，并提示先去 Magpie 核对；SHALL NOT 自动重试。

浏览器到 host 的消费请求超时 SHALL 不短于 host 对网关请求的超时；浏览器侧超时也按结果不确定提示。

#### Scenario: 结果不确定时锁定
- **GIVEN** `codex-reset` 请求在网关返回前连接中断（或返回 502）
- **WHEN** 消费结束，用户再次对同一账号点「使用…」
- **THEN** 第一次显示「结果无法确认，请先在 Magpie 核对，不要重试」；第二次准备被拒绝；网关 mock 只收到过 1 个 `codex-reset`

#### Scenario: 网关明确拒绝时不锁定
- **GIVEN** `codex-reset` 返回 `401`，错误体说明需要完整权限的 gateway key
- **WHEN** 消费结束，用户再次对同一账号点「使用…」
- **THEN** 第一次显示脱敏后的网关错误；第二次可以正常进入准备阶段

#### Scenario: 未消耗的结果
- **GIVEN** `codex-reset` 返回 `200 {code: "nothing_to_reset", windows: 0}`
- **WHEN** 消费结束
- **THEN** 界面说明没有窗口需要重置、重置卡未被消耗；该账号未被锁定

### Requirement: 侧边栏额度开关

插件设置页 SHALL 提供侧边栏用量开关（与 Magpie 官方用语对齐，侧栏相关文案统一称「用量」（重置卡相关的「重置额度」等文案不变）：中文开关文案为「在侧边栏常驻显示用量」，侧栏标题为「Magpie 用量」；`role="switch"`，默认关闭），其值 SHALL 持久化在插件 host 设置的 `sidebarUsage` 布尔字段中；字段缺失时按 `false` 处理，写入非布尔值 SHALL 被拒绝（400）且设置不变。开关关闭时，客户端 SHALL NOT 渲染任何侧栏额度 UI，也 SHALL NOT 发起卡片请求。

#### Scenario: 开关关闭时不渲染也不请求

- **GIVEN** `sidebarUsage` 为 `false`
- **WHEN** 侧栏渲染完成
- **THEN** `sidebar.footer.action` 中没有额度卡片与 icon，客户端没有发出 `GET cards`

#### Scenario: 开关持久化

- **GIVEN** 设置页把 `sidebarUsage` 写为 `true`
- **WHEN** 重新读取设置
- **THEN** 返回的 `sidebarUsage` 为 `true`；写入 `"yes"` 等非布尔值返回 400 且设置不变

### Requirement: 侧边栏显示窗口档位（多选）

插件 host 设置 SHALL 提供 `sidebarWindows` 数组：元素取值 `fiveHour`、`weekly`、`monthly`，至少一项、不得重复，SHALL 按规范顺序（`fiveHour` → `weekly` → `monthly`）持久化与返回；字段缺失时按 `["weekly"]` 处理。空数组、含未知项、非数组或非字符串项 SHALL 被拒绝（400）且设置不变。为兼容 0.6.7，读取时 SHALL 把旧的单值 `sidebarWindow`（`weekly`/`fiveHour`/`tightest`）迁移为对应数组（`tightest` 迁移为三项），且不再写回旧字段。设置页 SHALL 以多选 checkbox 呈现（每个档位一个 `input[type=checkbox][data-sidebar-window]`）并附说明文案；用户取消最后一项时 SHALL NOT 写入设置，并 SHALL 给出「至少保留一个档位」的提示。

客户端 SHALL 按勾选集合决定常驻卡每个上游显示的内容：勾选且网关存在的档位，每个显示一行；只勾一个且存在时 SHALL 保持单行布局（名称后括号跟窗口名）；勾选多个且存在多项时 SHALL 以「上游名称单独一行 + 每个窗口一行」呈现，行顺序固定为 5 小时 → 周 → 月，每行包含窗口名、到期时间与读数，并各带一条整宽进度条。勾选的档位在该上游都不存在时，SHALL 回退到该上游读数最高的窗口，再退到网关 `display`/「无限」，最后只有 `balance` 时显示余额；SHALL NOT 显示空读数或伪造档位，回退行的窗口名 SHALL 用 `title` 说明原因。标题行 SHALL 只包含刷新与展开/收起按钮，SHALL NOT 增加额外的说明 icon。

#### Scenario: 只勾一个档位

- **GIVEN** `claude` 同时有 `5 hours`（`used` 44）与 `7 days`（`used` 20）窗口，`sidebarWindows` 为 `["weekly"]`
- **WHEN** 渲染常驻卡
- **THEN** 该上游显示单行 `Claude (7 days)`、`20%`，不显示 `44%`，且没有多行块

#### Scenario: 勾选多个档位

- **GIVEN** `claude` 同时有 `5 hours`（`used` 50）、`7 days`（`used` 20）与 `30 days`（`used` 61）窗口，`sidebarWindows` 为 `["monthly", "weekly", "fiveHour"]`
- **WHEN** 渲染常驻卡
- **THEN** 该上游先显示名称 `Claude`，随后三行依次是 `5 hours`、`7 days`、`30 days`（网关写法照抄），每行带到期时间、读数与独立进度条
- **AND** 窗口名不再包在括号里

#### Scenario: 缺少勾选的档位时回退并说明

- **GIVEN** 某上游只有 `7 days` 窗口，`sidebarWindows` 为 `["fiveHour", "monthly"]`
- **WHEN** 渲染常驻卡
- **THEN** 该上游显示 `(7 days)` 与其读数，窗口名的 `title` 说明该上游没有勾选的档位
- **AND** 只有余额或只有 `display` 的上游仍然显示可用的内容，不出现空读数

#### Scenario: 非法档位被拒绝

- **GIVEN** 当前 `sidebarWindows` 为 `["weekly"]`
- **WHEN** 写入 `[]`、`["7d"]`、`"weekly"`、`null` 或 `5`
- **THEN** host 返回 400，`GET settings` 仍返回 `["weekly"]`

#### Scenario: 0.6.7 单值迁移

- **GIVEN** 设置文件里只有旧字段 `sidebarWindow: "fiveHour"`
- **WHEN** 读取设置
- **THEN** `GET settings` 返回 `sidebarWindows: ["fiveHour"]`；之后任意偏好写入落盘为 `sidebarWindows` 且不再包含 `sidebarWindow`

### Requirement: 侧边栏常驻额度卡

开关打开时，客户端 SHALL 在官方槽位 `sidebar.footer.action` 渲染常驻卡：每个上游显示「侧边栏显示窗口档位」勾选的窗口（默认只有 `7 days`），单行布局下窗口名照抄网关原文并紧跟名称后的括号里，多选布局见该要求；每行读数左侧 SHALL 显示该窗口的绝对重置时间（当年 `M/D HH:mm`，跨年 `YYYY/M/D HH:mm`，完整时间放在 `title` 属性）；网关未提供该窗口 `resetsAt`（例如某个滚动窗口当前无用量）时 SHALL 显示 `—` 并在 `title` 说明网关未提供重置时间，SHALL NOT 推算或补造时间。所选档位缺失时按「侧边栏显示窗口档位」回退；没有数字读数时显示网关 `display` 文本或「无限」，只有 `balance` 时显示余额，两者都没有才显示 `—`。常驻卡正文 SHALL 限高 320px，超出时在卡内滚动；容器溢出时卡片底部 SHALL 保留一行提示带（高度恒定为 16px），只要仍有内容在折叠线以下就 SHALL 在该带内显示无分割线的双下箭头，滚到底后箭头 SHALL 隐藏但提示带高度 SHALL 保留，卡片 SHALL NOT 因箭头出现/消失发生位移（详见「侧边栏卡片的展开、收起与读取」的溢出提示要求）。常驻卡 SHALL NOT 使用 border；顺序 SHALL 按网关返回顺序；同一 `provider` 有多张卡片时，这些卡片 SHALL 归到该 `provider` 在结果中首次出现的位置，组内保持网关顺序（见「侧边栏多账号分段」）；整张卡 SHALL 只有一个刷新入口；除刷新按钮外，只有标题行是交互目标。

#### Scenario: 默认档位只显示周窗口

- **GIVEN** 网关返回 6 张卡片：其中 `claude` 同时有 `5 hours` 与 `7 days` 窗口，其余各只有 `7 days`
- **WHEN** 渲染常驻卡
- **THEN** 每行的窗口名在名称后的括号中显示（如 `Claude (7 days)`），读数为对应上游的 `7 days` 读数（`claude` 不显示 `5 hours`）。
- **AND** 六个上游都渲染在卡内；正文超过 320px 时出现滚动，底部提示带显示双下箭头，卡片本身不再按「5 行」截断

#### Scenario: 收起行显示到期时间

- **GIVEN** `claude` 卡片只有 `7 days` 窗口（`used` 为 20，`resetsAt` 为本地时间 2026-11-20 11:00）
- **WHEN** 渲染常驻卡
- **THEN** 该行依次显示 `Claude (7 days)`、`11/20 11:00`、`20%`，进度条宽度为 20%
- **AND** 该行没有 `resetsAt` 时不显示到期时间，只有余额的行也不显示

#### Scenario: 缺少勾选档位时回退到最紧窗口

- **GIVEN** 某上游只有 `5 hours` 窗口（`used` 44）且没有周窗口，`sidebarWindows` 为 `["weekly"]`
- **WHEN** 渲染常驻卡
- **THEN** 该行显示 `5 hours 44%`，不显示空读数或伪造的 `7 days`，窗口名的 `title` 说明这是回退

#### Scenario: 只有余额的上游不显示破折号

- **GIVEN** 网关返回的 `deepseek` 卡片没有窗口、`balance` 为 `¥42.50`
- **WHEN** 渲染常驻卡
- **THEN** `deepseek` 行显示 `¥42.50`，没有 `—` 也没有进度条

#### Scenario: 读取失败的行不伪造读数

- **GIVEN** 网关返回的 `codex` 卡片带 `error: "token expired"`
- **WHEN** 渲染常驻卡
- **THEN** `codex` 行显示「读取失败」且没有百分比与进度条；展开卡中显示该错误文本

#### Scenario: 单一刷新入口

- **GIVEN** 常驻卡已渲染
- **WHEN** 查找所有刷新控件
- **THEN** 只有头部一个刷新按钮；点击它发出一次 `POST cards {all:true}`，每张卡片上没有独立刷新控件

#### Scenario: 同一上游卡片不相邻时归到首次出现处

- **GIVEN** 网关依次返回 `codex`（user a）、`claude`、`codex`（user b）三张卡片
- **WHEN** 渲染常驻卡
- **THEN** 顺序为 `Codex` 组（a、b）在前、`Claude Code` 在后

### Requirement: 侧边栏卡片的展开、收起与读取（流内手风琴）

标题行 SHALL 提供一个带 `aria-expanded` 的展开/收起按钮，点击 SHALL 在展开与收起之间切换；标题行其余部分（刷新按钮除外）点击效果相同。常驻卡正文与双下箭头 SHALL NOT 可点击。滚动容器 SHALL 隐藏滚动条（`scrollbar-width:none`、`-ms-overflow-style:none` 且 `::-webkit-scrollbar{display:none}`），滚动能力保留。展开时客户端 SHALL 在同一张卡内以手风琴方式显示每个上游的全部窗口（网关 `display` 文字读数窗口除外，见「侧边栏进度条只对百分比读数绘制」）、重置时间、余额、重置机会与错误：明细在流内变高、占掉侧栏列表的可用高度，SHALL NOT 以浮层覆盖列表内容；明细自身 SHALL 限高并内部滚动。收起正文与展开明细 SHALL 共用同一条溢出提示规则：容器溢出时卡片底部 SHALL 始终保留 16px 提示带；只要容器里还有内容在折叠线以下，提示带内 SHALL 显示双下箭头，滚动到底部后箭头 SHALL 隐藏（用 `visibility:hidden`，占位保留）。侧栏收起（`wide === false`）时 SHALL 只渲染一个 Magpie icon 按钮，点击打开 320px 浮层。读取 SHALL 只由用户动作或页面事件触发并以 60 秒 TTL 缓存，SHALL NOT 使用其它定时器轮询；用户显式开启的 `sidebarRefreshMinutes` 定时刷新是唯一例外，它按间隔发送全量刷新（见「侧边栏额度定时刷新」）。读取失败 SHALL NOT 影响目录同步、模型选择与生成。

#### Scenario: 标题行的开关负责展开与收起

- **GIVEN** 常驻卡已渲染
- **WHEN** 点击标题行的展开按钮，再点击展开后标题行的同一按钮
- **THEN** 第一次点击后出现明细且按钮 `aria-expanded` 为 `true`；第二次点击后明细消失、回到收起正文，`aria-expanded` 为 `false`

#### Scenario: 展开顶上去而不是盖住列表

- **GIVEN** 常驻卡已渲染，侧栏列表容器高度为 H1
- **WHEN** 点击标题行展开
- **THEN** 卡片在流内变高，侧栏列表容器高度变为 H2 且 H2 < H1；列表内容仍完整可见、不被任何浮层覆盖；收起后回到 H1

#### Scenario: 正文与双箭头不触发展开

- **GIVEN** 常驻卡已渲染且存在双下箭头
- **WHEN** 点击卡片正文或双下箭头
- **THEN** 明细不出现；双下箭头没有 `role="button"` 或键盘交互

#### Scenario: 双下箭头随滚动位置出现和消失

- **GIVEN** 常驻卡收起时正文超过 320px；展开后明细高于限高
- **WHEN** 分别渲染收起正文与展开明细
- **THEN** 两种状态在还有内容未显示时都在卡片底部显示双下箭头，滚动容器没有可见滚动条
- **AND** 滚动到底部后双下箭头隐藏，但底部提示带仍占 16px，卡片高度不变；回滚到中间时箭头再次出现

#### Scenario: 缺少重置时间显示破折号

- **GIVEN** 某窗口（如 `5 hours`）有读数但网关没有下发 `resetsAt`
- **WHEN** 渲染常驻卡
- **THEN** 该窗口的到期时间位置显示 `—`，`title` 说明网关未提供重置时间，不出现推算时间

#### Scenario: 侧栏收起只留 icon

- **GIVEN** `wide` 为 `false`
- **WHEN** 渲染 `sidebar.footer.action`
- **THEN** 只有带 `aria-label`/tooltip「Magpie 用量」的 icon 按钮，没有常驻卡与百分比

### Requirement: 用量入口与颜色（AMD4）

设置页 SHALL NOT 提供独立的「用量」栏目或常驻「刷新全部」；刷新只在每张卡片上进行，单卡刷新的提示与失败原因显示在该卡片所在分组。没有卡片时，用量状态显示在连接面板，并在空或失败时提供「获取模型与用量」：先重新同步目录，成功后发一次全量刷新（`{all: true}`），同步失败则不刷新并显示原因。窗口用量条 SHALL 按 `used` 着色：≤70 蓝色（business），大于 70 且小于 90 橙色（warn），≥90 红色（error）。窗口用量条的填充段 SHALL 两端为圆角：`settingsCss` 中 `.dmg-fill` 声明的 `border-radius` SHALL 与 `.dmg-track` 相同且非零。

插件 SHALL NOT 使用定时器轮询刷新端点；唯一的定时刷新是用户显式开启的侧栏额度定时刷新（见「侧边栏额度定时刷新」），它按配置间隔发送全量刷新，不属于轮询。设置页与侧栏额度卡片的读取 SHALL 只发生在用户动作、页面事件或用户显式开启的定时刷新上：打开设置页、打开侧栏并挂载常驻卡、用户点击刷新、用户展开侧栏卡片、页面重新可见、以及 `sidebarRefreshMinutes` 大于 0 时按该间隔定时刷新（事件驱动的读取在客户端 60 秒 TTL 内不重复请求）。侧栏卡片的读取规则见「侧边栏额度卡片」与「侧边栏额度定时刷新」。

#### Scenario: 用量条三档颜色（AMD4）

- **GIVEN** 卡片窗口 `used` 分别为 0、70、70.5、71、89.9、90、100
- **WHEN** 渲染设置页
- **THEN** 用量条档位依次为 normal、normal、warn、warn、warn、high、high

#### Scenario: 有卡片时没有整体刷新（AMD4）

- **GIVEN** 卡片端点返回一张 codex 卡片
- **WHEN** 渲染设置页
- **THEN** 页面没有「刷新全部」或「获取模型与用量」按钮，也没有用量状态栏；只有该卡片自己的「刷新」

#### Scenario: 目录同步失败时不发全量刷新

- **GIVEN** 卡片为空，设置写入（目录同步）返回 502
- **WHEN** 用户点击「获取模型与用量」
- **THEN** 不发出全量刷新，连接面板显示失败原因

#### Scenario: 用量条填充两端圆角

- **GIVEN** 设置页把样式表作为字符串导出（`settingsCss`）
- **WHEN** 解析其中 `.dmg-track` 与 `.dmg-fill` 的 `border-radius` 声明
- **THEN** 两者都声明了相同且非零的 `border-radius`（46% 进度时末端视觉为圆弧，由预览验收确认）

#### Scenario: 没有定时器轮询

- **GIVEN** `sidebarRefreshMinutes` 为 0 且设置页与侧栏卡片已打开
- **WHEN** 等待超过任何合理轮询间隔
- **THEN** 客户端没有发出额外 `GET cards` 或 `POST cards`；只有用户显式把 `sidebarRefreshMinutes` 设为正数时，卡片才按该间隔定时刷新

### Requirement: 手动刷新用量
设置页 SHALL 提供两种刷新，都只由用户点击触发：
- 单张卡片的「刷新」：发送 `POST /magpie/quotas/refresh?provider=<provider>&user=<user>`；卡片没有 `user` 时省略该参数。provider SHALL 取自当前显示的这张卡片；
- 全量刷新：发送不带参数的 `POST /magpie/quotas/refresh`，界面上只经「获取模型与用量」触发（AMD4）。

host SHALL 只接受以下两种互斥的请求形状：`{all: true}`，或 `{provider, user?}`。单卡请求的 `(provider, user)` SHALL 与当前代最近一次读到的某张卡片完全一致，包括卡片有 `user` 时必须提供相同的 user；否则返回 400，不向网关发请求。两种形状混用或 provider 为空，同样返回 400。

host SHALL 对每一代维护一个刷新闸门：同一时刻最多只有一个刷新请求（单卡或全部）发往网关。新请求先按上文规则校验，非法则返回 400，并且不影响闸门。闸门被占用时：
- 进行中的刷新覆盖新请求的目标（进行中的是「刷新全部」，或者两者是同一张卡片）：新请求等待它结束，直接得到它的结果，不另发请求；
- 不覆盖（进行中的是单卡，而新请求是「刷新全部」或另一张卡片）：新请求等进行中的刷新结束（不论成功或失败），重新检查当前代和闸门，再按自己的目标发出一次刷新。等待期间发生换代时，按代际规则丢弃，不发请求。

刷新进行中，客户端的刷新按钮 SHALL 处于禁用态。

刷新进行中时到达的卡片读取（GET），SHALL 等待该刷新结束并直接返回刷新的结果，不另向网关发 `GET /magpie/quotas/cards`。没有刷新进行时，同代内同一时刻最多一个卡片读取在进行，重复请求复用它的结果。只有卡片读取或刷新的 2xx 结果才能更新卡片状态，且必须同时满足两个条件：属于当前代，并且该结果的序号大于当前已提交结果的序号。序号属于真正发往网关的那次请求：取得闸门、确认当前代之后，在实际发出请求的那一刻分配。复用进行中刷新的请求，以及跟随刷新的 GET，都沿用被复用那次请求的序号，不另外分配，也不会自己推进提交水位。400 和请求失败都不是卡片结果，SHALL NOT 更新卡片、推进序号，也不得释放其它请求持有的刷新闸门。

刷新返回 2xx，且未被序号规则丢弃时，SHALL 用响应中的卡片集合替换当前显示。显示的读取时间 SHALL 取自响应，不由插件生成。读取时间没有变化时，SHALL 提示「Magpie 未重新读取（可能处于节流间隔内）」，不得宣称数据已更新。刷新失败（非 2xx 或网络错误）时，SHALL 保留刷新前的卡片，并显示失败原因。

#### Scenario: 刷新单张卡片
- **GIVEN** 显示一张 `provider: "codex"`、`user: "u@example.com"` 的卡片
- **WHEN** 用户点击它的刷新
- **THEN** 网关 mock 恰好收到 1 个 `POST /v1/magpie/quotas/refresh?provider=codex&user=u%40example.com`；卡片读取时间更新为响应中的值；刷新进行中按钮为禁用态

#### Scenario: 冷启动时获取模型与用量
- **GIVEN** 卡片区为空状态，网关 mock 对不带参数的刷新返回 2 张卡片
- **WHEN** 用户点击「获取模型与用量」
- **THEN** 先发出一次目录重新同步，成功后 mock 收到 1 个不带 query 的 `POST /v1/magpie/quotas/refresh`，之后显示 2 张卡片，「获取模型与用量」按钮消失

#### Scenario: 节流期内返回旧读数
- **GIVEN** 卡片读取时间为 T，网关 mock 对刷新返回 200，读取时间仍为 T
- **WHEN** 用户点击该卡片的刷新
- **THEN** 显示的读取时间仍为 T，并显示「未重新读取」提示

#### Scenario: 非法刷新目标被拒绝
- **GIVEN** 当前代读到的卡片只有 `{provider: "codex", user: "u@example.com"}`
- **WHEN** 客户端分别提交：`{provider: ""}`、`{provider: "codex"}`（省略 user）、`{provider: "codex", user: "other@example.com"}`、`{provider: "codex", user: "u@example.com", all: true}`
- **THEN** 每次响应状态都为 400，网关 mock 收到的刷新请求数为 0

#### Scenario: 并发刷新复用进行中的那一次
- **GIVEN** 客户端 1 发起的全量刷新尚未返回
- **WHEN** 客户端 2 对 codex 卡片发起单卡刷新，之后客户端 1 的刷新返回读取时间 T2
- **THEN** 网关 mock 总共只收到 1 个刷新请求；两个客户端都得到状态 200、读取时间为 T2 的卡片结果

#### Scenario: 旧响应晚到不覆盖新结果
- **GIVEN** 先发起的卡片读取 R1 被 mock 延迟；之后发起的刷新 R2 先返回，读取时间为 T2
- **WHEN** R1 带着读取时间 T1 晚到（T1 < T2）
- **THEN** 显示的卡片仍为 R2 的结果，读取时间为 T2

#### Scenario: 刷新进行中打开的页面得到刷新结果
- **GIVEN** 刷新 F 已发出且尚未返回；网关 mock 的缓存读数为 T1，F 将返回 T2
- **WHEN** 另一页面此时读取卡片（G），之后 F 返回
- **THEN** G 不发出 `GET /v1/magpie/quotas/cards`，等 F 结束后得到读取时间 T2；最终显示的读取时间为 T2

#### Scenario: 单卡刷新进行中时发起全量刷新
- **GIVEN** 当前卡片有 `{provider: "codex", user: "u@example.com"}`；对它的单卡刷新 A 已发出、尚未返回
- **WHEN** 另一个客户端发起全量刷新，之后 A 返回
- **THEN** A 返回之后，网关 mock 才收到 1 个不带 query 的 `POST /v1/magpie/quotas/refresh`；任何时刻同时进行的刷新请求都不超过 1 个；全量刷新的调用方拿到的是这次全量刷新的结果

#### Scenario: 等待中的刷新不被跟随者压过
- **GIVEN** 当前卡片有 A、B 两张；单卡刷新 A 已发出、尚未返回，A 的响应 T_A 中 B 仍是旧值
- **WHEN** 依次发生：客户端请求刷新单卡 B（不覆盖 A，于是等待）；另一页面读取卡片 G（跟随 A）；A 返回 T_A；B 取得闸门并发出，mock 延迟后返回带 B 新值的 T_B
- **THEN** G 得到 T_A，且不额外发出 `GET /v1/magpie/quotas/cards`；最终显示的卡片为 T_B；网关先后只收到 A、B 两个刷新请求，任何时刻同时进行的都不超过 1 个

#### Scenario: 刷新失败后闸门释放
- **GIVEN** 刷新 F 持有闸门，网关 mock 对 F 返回 502，当前卡片读取时间为 T0
- **WHEN** F 结束后，用户再次刷新，mock 这次返回 T2
- **THEN** F 失败后卡片仍为 T0；第二次刷新正常发出并得到 T2

#### Scenario: 受限 key 冷启动获取用量仍为空
- **GIVEN** 卡片端点返回 `200 {data: []}`，网关 mock 对不带参数的刷新也返回 `200 {data: []}`
- **WHEN** 用户点击「获取模型与用量」
- **THEN** 卡片区仍为空状态，并追加显示需要 Magpie 管理员先读取一次的提示；提示中没有「打开共享」或「增加权限」字样

#### Scenario: 刷新失败保留原卡片
- **GIVEN** 网关 mock 对刷新返回 502
- **WHEN** 用户点击某张卡片的刷新
- **THEN** 卡片内容与刷新前一致，并显示包含 `502` 的错误

### Requirement: Codex 速度切换

对网关目录中 `service_tiers` 含 id `priority` 的模型，当前选择的 provider 为任一本插件归属 route 时，输入框右侧 SHALL 显示「速度」选择（标准 / 快速）。

速度状态 SHALL 只在 host 进程内存中保存「选择了快速」的会话集合：默认为标准；选标准时从集合中移除；host 重启后全部恢复为标准。

生成时：会话在快速集合中、且请求模型支持 `priority`，请求体带 `service_tier: "priority"`；其它情况请求体不含 `service_tier` 键。当前模型不支持 `priority`，或当前 provider 不是本插件 route 时，速度控件 SHALL 不显示。设置速度时，`tier` 不是 `standard` 或 `fast` 的请求 SHALL 被拒绝（400）。

#### Scenario: 快速模式请求带 priority（两种协议）
- **GIVEN** 会话 S 设为快速；Responses 模型 `codex/gpt-6.1-sol` 与一个 `native_endpoints` 为空、`service_tiers` 含 `priority` 的 Chat 模型
- **WHEN** S 分别用这两个模型各发送一条消息
- **THEN** `POST /v1/responses` 与 `POST /v1/chat/completions` 的请求体都含 `"service_tier": "priority"`

#### Scenario: 归属 route 上显示速度控件
- **GIVEN** 当前选择为 provider `dsh-magpie-connector-codex`、model `codex/gpt-6.1-sol`，该模型 `service_tiers` 含 `priority`
- **WHEN** 渲染输入框
- **THEN** 速度控件在 DOM 中；把选择换成 provider `codex`（本插件以外的 route）的同名模型后，速度控件不在 DOM 中

#### Scenario: 标准模式与其它会话不带字段
- **GIVEN** 会话 A 设为快速，会话 B 从未设置
- **WHEN** B 用 `codex/gpt-6.1-sol` 发送一条消息；然后 A 改回标准，也发送一条
- **THEN** 这两次请求体都不含 `service_tier` 键

#### Scenario: 不支持的模型不显示且不带字段
- **GIVEN** 会话 S 在 Codex 模型上选了快速，随后切换到 `deepseek/deepseek-flash`
- **WHEN** 渲染输入框，然后 S 发送一条消息
- **THEN** 速度控件不在 DOM 中；请求体不含 `service_tier` 键

#### Scenario: host 重启后回到标准
- **GIVEN** 会话 S 设为快速
- **WHEN** 重建速度控制器（模拟 host 重启）后，S 用 `codex/gpt-6.1-sol` 发送一条消息
- **THEN** 请求体不含 `service_tier` 键

#### Scenario: 非法 tier 被拒绝
- **GIVEN** 会话 S 处于标准
- **WHEN** 客户端为 S 设置速度 `turbo`
- **THEN** 响应状态为 400，S 仍为标准

### Requirement: 设置导航自身行使用 Magpie 鸟形图标（AMD2）
插件 SHALL 通过官方 `settings.section.icon` 槽，以与页面相同的 `dsh-magpie-connector` id 提供本地鸟形品牌图标，使用宿主 size、随 currentColor 适应主题，保留文字、点击和可访问性语义。插件 MUST NOT 按 label 识别导航行或添加私有 marker、MutationObserver、按钮伪元素覆盖。图标槽缺失时 SHALL 保留宿主默认字形且不阻塞页面注册。旧 connect 或其它同名设置行 SHALL 不被改动。

图标 SHALL 由官方槽注册生命周期管理，支持对话框晚挂载和重建，卸载时释放自身图标注册，不留下专用样式或 marker。来源许可 SHALL 随包保留。

#### Scenario: 鸟形图标只标记自身导航行
- **GIVEN** 设置导航中同时有本插件 Magpie 行、旧 connect 行和其它行，且可能具有相同 label
- **WHEN** client apply，之后导航重新挂载
- **THEN** 只有 id 为 dsh-magpie-connector 的行显示一个 currentColor 鸟形图标，不叠加默认齿轮；旧 connect/其它行及导航文字、点击行为不变

#### Scenario: 卸载清理与缺失入口静默降级
- **GIVEN** 本插件已注册图标，或宿主未声明图标槽
- **WHEN** 导航变化，然后卸载 client，再重新插入导航
- **THEN** 缺失图标槽不影响页面；卸载后图标注册释放、无 marker 或图标专用样式，默认字形由宿主恢复

### Requirement: 禁用不删除用户数据
在 manifest 中把插件设为 `enabled: false` 并重新 build 后，插件 SHALL NOT 删除 credentials 中任何线路凭据，也 SHALL NOT 删除插件设置文件（含 `knownOwners`）。插件的 dispose 路径 SHALL 只释放 route 注册、设置路由、计时器与连接，不执行任何删除操作。

各清理步骤 SHALL 相互独立执行：注册句柄的 disposer 抛错（例如宿主通知监听器抛 `INVARIANT`）时，runtime 关闭（中止后台请求与进行中的流、置 disposed）、设置路由注销与其它清理 SHALL 仍然执行；所有清理结束后才汇总报告错误，且不产生未处理的 Promise rejection。dispose 之后插件 SHALL NOT 发起网关请求、写入设置或调用 `registerAdapter` / `replace`。

dispose SHALL 移除本插件经有效注册句柄拥有的全部 route，SHALL NOT 触碰其它 adapter 注册的 route（包括同前缀的冲突 route）。唯一例外是首次 `registerAdapter` 已提交 route 却因 `INVARIANT` 未返回句柄（见「归属 route 持久」）：此时插件没有句柄可以撤销，这些 route 会滞留在宿主注册表中直到 Host 重启，插件 SHALL 在设置响应 `routeRegistrationError` 中说明需要重启 Host。

#### Scenario: dispose 不删除数据
- **GIVEN** 已保存 key 与设置文件，插件处于挂载状态
- **WHEN** 卸载插件（dispose）
- **THEN** credentials 服务的 `unset` 未被调用，设置文件仍存在且字节不变，本插件此前经句柄拥有的 route 都已不在 provider 列表中

#### Scenario: dispose 时有进行中的请求
- **GIVEN** 一次目录同步正在进行
- **WHEN** 卸载插件
- **THEN** 该同步被中止，之后它的响应不会写入任何状态，进程中没有未处理的 Promise rejection

#### Scenario: 注册句柄 dispose 抛错时其它清理仍执行
- **GIVEN** 真实 Cordis 与 `@deepseek-ai/dsh-llm`；插件已成功注册 `dsh-magpie-connector-claude`（句柄已返回）；之后添加一个抛 code 为 `INVARIANT` 的 `llm/adapters-updated` 监听器；一次目录同步与一次生成流都在等待网关；另一个 adapter 注册了 `dsh-magpie-connector-zz`
- **WHEN** 卸载插件，随后网关对两者返回数据
- **THEN** 目录同步与生成流的请求都被中止（网关 mock 观察到连接关闭），流以取消或错误结束；卸载后设置文件字节不变，不再调用 `replace`；`dsh-magpie-connector-zz` 仍在 provider 列表中；dispose 以汇总错误结束且进程中没有未处理的 Promise rejection

#### Scenario: 尚未注册任何 route 时 dispose
- **GIVEN** 首次安装、`knownOwners` 为空，首次目录同步正在进行，尚未创建注册句柄
- **WHEN** 卸载插件，随后该同步返回含 `owned_by: "claude"` 的目录
- **THEN** dispose 不抛错；同步结果不提交，不调用 `registerAdapter` 或 `replace`，provider 列表中没有本插件 route，`knownOwners` 未写入，进程中没有未处理的 Promise rejection

### Requirement: 默认请求输出预算
插件 SHALL 为同时具备上下文窗口 C 与最大输出能力 O 的模型计算默认请求输出预算 B = `min(O, max(1, floor(C/4), floor(C/2) − 65536))`，并作为 `defaultMaxTokens` 下发；65536 等于 DSH compaction-basic 默认的 `headroomTokens`。只有 O 没有 C 时，B = O。没有 O 时，SHALL NOT 下发 `defaultMaxTokens`。上下文窗口与最大输出能力本身 SHALL 保持网关原值。`/models` 不区分 Max output 是否为 Magpie 管理员手动设置，插件 SHALL 对所有模型一律按公式计算。

#### Scenario: 大输出模型为压缩保留空间
- **GIVEN** 网关模型 `{id: "m", context_window: 500000, max_output_tokens: 393216}`
- **WHEN** 目录映射并解析该模型
- **THEN** `defaultMaxTokens` 为 184464，上下文窗口仍为 500000，保留的最大输出能力仍为 393216

#### Scenario: 小窗口按四分之一窗口预留
- **GIVEN** 网关模型 `{id: "a", context_window: 131072, max_output_tokens: 65536}` 与在线实测容量 `{id: "b", context_window: 272000, max_output_tokens: 128000}`
- **WHEN** 目录映射
- **THEN** `a`、`b` 的 `defaultMaxTokens` 依次为 32768 和 70464

#### Scenario: 输出能力不超过预算时保持不变
- **GIVEN** 网关模型 `{id: "a", context_window: 1000000, max_output_tokens: 393216}` 与 `{id: "b", context_window: 262144, max_output_tokens: 32768}`
- **WHEN** 目录映射
- **THEN** `a`、`b` 的 `defaultMaxTokens` 依次为 393216 和 32768

#### Scenario: 网关侧手动设置的输出上限同样收紧
- **GIVEN** 网关模型 `{id: "m", context_window: 524288, max_output_tokens: 393216}`（无论该值是否为 Magpie 管理员手动设置）
- **WHEN** 目录映射
- **THEN** `defaultMaxTokens` 为 196608

#### Scenario: 缺少上下文窗口时不收紧
- **GIVEN** 网关模型 `{id: "m", max_output_tokens: 4096}`，没有 `context_window`
- **WHEN** 目录映射
- **THEN** `defaultMaxTokens` 为 4096，模型信息不含 `context`

#### Scenario: 缺少最大输出能力时不下发预算
- **GIVEN** 网关模型 `{id: "m", context_window: 500000}`，没有 `max_output_tokens`
- **WHEN** 目录映射
- **THEN** 模型信息不含 `defaultMaxTokens`

### Requirement: 默认预算在适用窗口内通过宿主压缩检查
在 compaction-basic 默认配置（`headroomTokens` 65536、`thresholdRatio` 0.8、`retainRatio` 0.16）下，当 C ≥ 104026 时，对任意 O，默认请求输出预算 B SHALL 同时满足：压力预算 `C − B − 65536 > 0`；保留量 `floor((C − B) × 0.16)` 小于阈值 `floor(min(C × 0.8, C − B − 65536))`。C < 104026 时插件 SHALL 仍按同一公式计算、不丢弃该模型，但不保证通过这两项检查。

#### Scenario: 适用窗口内满足宿主两项压缩检查
- **GIVEN** 对每个容量组合构造一个带非空 id 的合法网关条目：(104026, 416104)、(131072, 65536)、(272000, 128000)、(500000, 393216)、(524288, 524288)、(1000000, 512000)、(1000000, 393216)、(262144, 32768)
- **WHEN** 逐个目录映射，用得到的 `defaultMaxTokens` 按上文两项检查计算
- **THEN** 每个组合的压力预算都大于 0，且保留量都小于阈值；其中 (524288, 524288) 与 (131072, 65536) 若直接以 O 作为预算，压力预算分别为 −65536 与 0

#### Scenario: 适用窗口以下不保证通过
- **GIVEN** 带非空 id 的合法网关条目 (104025, 416100)、(90000, 65536)
- **WHEN** 目录映射
- **THEN** 两者仍出现在目录中，`defaultMaxTokens` 依次为 26006 与 22500；按上文计算，两者都不满足“保留量小于阈值”

### Requirement: SDK 模型输出上限使用最大输出能力
适配器交给 pi-ai 的模型输出上限（`model.maxTokens`）SHALL 取模型的最大输出能力 O，而不是默认请求输出预算；没有 O 时 SHALL 保持既有的 16384 回退值。请求的 `maxTokens` 照旧原样转给 pi-ai。

#### Scenario: SDK 模型上限为最大输出能力
- **GIVEN** Responses 模型 `codex/gpt-6.1-sol` 与 Chat 模型 `deepseek/deepseek-flash`，两者都为 `{context_window: 500000, max_output_tokens: 393216}`
- **WHEN** 以 `maxTokens: 184464` 对两个模型各生成一次，截获交给 pi-ai 的模型参数
- **THEN** 两次 pi-ai 模型的 `maxTokens` 都为 393216；Responses 请求体 `max_output_tokens` 与 Chat 请求体 `max_completion_tokens` 都为 184464

#### Scenario: 没有最大输出能力时使用回退值
- **GIVEN** Chat 模型 `x/no-output` 只有 `context_window: 500000`
- **WHEN** 直接调用适配器、不带 `maxTokens` 生成一次，截获交给 pi-ai 的模型参数
- **THEN** pi-ai 模型的 `maxTokens` 为 16384，Chat 请求体不含 `max_completion_tokens` 键

<!-- AMD3 2026-10-26：本文件的分组/真实身份与品牌要求保留；AUTO effort 官方同步及单值展示仅见同 change auto-model-routing delta，不改变 adapter/传输或 sidebar 源码。 -->

### Requirement: 设置写入的凭据隔离与失败恢复

一次设置写入可能同时改线路数组与多条线路的 key / Access 凭据，而凭据写入不是事务。插件 SHALL 在任何凭据改动前，把本次打算写入的 `(线路 id, 字段)` 列表持久化为 pending 标记；全部凭据与线路配置写入成功后才移除标记。

删除线路、切回直连或清除 Access 时，插件 SHALL 先尝试清除该线路可写凭据；任一凭据清除失败时 SHALL NOT 提交线路/接入方式变更，SHALL 返回错误并保留 pending 标记。带 pending 标记的 runtime 重建后 SHALL 拒绝新的网关操作与目录同步，但设置读取 SHALL 仍可用并返回 `pending: [{lineId, field}]`（不含明文）；该读取 SHALL NOT 探测、换代或同步。

写入失败的错误响应 SHALL 在 `MAGPIE_SETTINGS_WRITE_FAILED` 之后附底层原因（`; cause: …`）：凭据服务或设置存储抛出的错误文本是唯一可操作的信息（例如宿主凭据文件权限过宽时的文件路径与 `chmod 600` 提示），插件 SHALL NOT 只用通用文案替换它。原因文本 SHALL 先对已知秘密与本轮尝试写入的值脱敏，再截断到固定上限（`WRITE_CAUSE_MAX`，与 `CHECK_REASON_MAX` 同为 300），顺序颠倒会在边界处留下秘密前缀。底层抛出值无法字符串化时 SHALL 仍返回 500 并保留 pending，只是不带 `cause`；该失败 SHALL NOT 降级成通用错误处理返回其它状态码。

#### Scenario: 写入失败的错误响应带出底层原因

- **GIVEN** 线路 2 的 key 写入时凭据服务抛错，错误文本含凭据文件路径与 `chmod 600` 修复提示
- **WHEN** 客户端保存该线路
- **THEN** 响应为 500 且 `MAGPIE_SETTINGS_WRITE_FAILED` 后附 `; cause: ` 与该错误文本；线路列表不提交，pending 标记仍持久化

#### Scenario: 错误原因先脱敏再截断

- **GIVEN** 线路 2 已保存旧 key，本轮尝试写入新 key，凭据服务的错误文本同时包含两者，且新 key 跨越原因文本长度上限
- **WHEN** 保存失败
- **THEN** 响应中不出现旧 key 或新 key 的任何片段；`cause` 在边界处是 `[redacted]` 的前缀而不是新 key 的前缀，且长度不超过 `WRITE_CAUSE_MAX`

#### Scenario: 删除线路凭据清理失败时不提交删除

- **GIVEN** 线路 2 的 key 可写，credentials 服务对它 `unset` 时抛错
- **WHEN** 客户端删除线路 2
- **THEN** 响应为非 2xx 且含 `MAGPIE_SETTINGS_WRITE_FAILED`；线路 2 仍存在并保持原配置；pending 标记已持久化；重建 runtime 后新的操作被拒绝，显式重试清理成功后才恢复

#### Scenario: 切回直连清 Access 失败时接入方式不变

- **GIVEN** 线路 1 接入方式为 cloudflare，两项 Access 凭据可写，其中一项 `unset` 时抛错
- **WHEN** 客户端把线路 1 切回直连并保存
- **THEN** 响应为非 2xx 且含 `MAGPIE_SETTINGS_WRITE_FAILED`；线路 1 接入方式仍为 cloudflare；pending 标记已持久化，重试成功后接入方式才变为 direct

#### Scenario: 删除线路凭据清理成功后提交删除

- **GIVEN** 线路 2 的 key 与 Access 均可写，pending 为空
- **WHEN** 客户端删除线路 2
- **THEN** 响应 2xx；线路 2 从 `lines` 移除，其凭据引用被清除，响应 `pending` 为空；下一次网关操作不被拒绝

### Requirement: pending 恢复与完整重试

「完整重试」SHALL 指提交整表 lines：host 先按 D3 的凭据三态处理 lines 内的字段，再对 pending 中**不属于已提交 lines** 的 `(lineId, field)` 自动清理——可写引用执行 `unset`，来自启动环境的引用记为 `retainedCredentials`；只有全部凭据写入、清理与 lines 提交都成功后才清空 pending 并恢复网关操作与同步。清理失败时 lines 不提交、pending 保留、响应为 `MAGPIE_SETTINGS_WRITE_FAILED`。新建线路写凭据前 SHALL 把其随机 id 持久化到 pending；lines 提交失败时其已写入的派生凭据在下一次成功提交的不含该 id 的整表 lines 中被自动 unset（随机 id 不会分配给未来线路）。pending 标记 SHALL 可包含已删除或未提交线路的 id。

#### Scenario: 重启后设置读取仍可用并返回 pending

- **GIVEN** 上一次写入把 pending 持久化为 `[{lineId: "9f0e7d6c", field: "key"}]`，随后 runtime 重建
- **WHEN** 客户端读取设置
- **THEN** 响应 2xx 且含 `pending: [{lineId: "9f0e7d6c", field: "key"}]`（无明文）；该次读取不探测、不换代、不发 HTTP、不更新选择（`activeLineId` 保持该次读取前的内存值，可为 null）；网关操作仍被拒绝

#### Scenario: 完整重试清空 pending 后恢复

- **GIVEN** pending 为 `[{lineId: "9f0e7d6c", field: "key"}]` 且线路 `9f0e7d6c` 仍存在
- **WHEN** 客户端提交整表 lines 并对该字段提交 `null`，全部写入成功
- **THEN** 响应 `pending` 为空；线路 2 的 key 已清除；之后的网关操作恢复正常

#### Scenario: 新建线路提交失败后按 pending 清理 orphan

- **GIVEN** 新增线路获得随机 id `9f0e7d6c` 并写入了派生 key，但 lines 提交失败
- **WHEN** runtime 重启后读取设置（pending 含该 id），随后提交一份不包含 `9f0e7d6c` 的整表 lines 并成功
- **THEN** 响应 `pending` 为空，`9f0e7d6c` 的派生 key 已被 `unset`（若来自启动环境则列入 `retainedCredentials`）；之后新增线路获得不同的随机 id，不会读取该残留凭据

### Requirement: 旧格式升级（BREAKING）

插件 SHALL NOT 读取或迁移旧版设置（顶层 `baseUrl`）与旧版固定凭据引用（`MAGPIE_API_KEY`、`MAGPIE_ACCESS_CLIENT_ID`、`MAGPIE_ACCESS_CLIENT_SECRET`），也 SHALL NOT 注册旧 route `dsh-magpie-connector`。当持久化设置缺少合法的 `lines` 数组时，插件 SHALL 以空线路列表启动并视为未配置：`activeLineId` 为 null、不向任何网关地址发起请求。旧设置没有 `knownOwners`，因此此时不注册任何 LLM route：宿主层面对任何本插件 route 的调用都以 `NO_ADAPTER` 拒绝。插件 adapter 本身被直接调用时（单元层入口 `MagpieAdapter.prepareCall` / `stream`）SHALL 以 `MAGPIE_NOT_CONFIGURED` 结束。插件 SHALL NOT 解析旧固定引用、SHALL NOT 在 HTTP 响应或日志中出现旧配置内容或秘密、SHALL NOT 删除旧 settings 文件内容或旧凭据记录（由用户自行清理），并在设置响应中标记需要重新配置。

#### Scenario: 升级后旧配置被忽略且不删除

- **GIVEN** `settings.json` 只有旧版 `baseUrl`、没有 `lines` 与 `knownOwners`；`MAGPIE_API_KEY` 与 `MAGPIE_ACCESS_*` 仍已配置
- **WHEN** 插件启动、读取设置；经宿主 `listProviders()` 查询；直接对 `MagpieAdapter` 以 route `dsh-magpie-connector-claude` 调用 `prepareCall` 并 `stream` 一次
- **THEN** 设置响应 `lines` 为 `[]`、`activeLineId` 为 null；provider 列表中没有任何 id 以 `dsh-magpie-connector` 开头的 route；直接调用的流以 `MAGPIE_NOT_CONFIGURED` 结束；网关 mock 收到 0 个请求；插件未解析旧固定引用（credentials 的 `resolve` 未被这些引用调用）、未调用 `unset`，旧 settings 文件字节不变，响应与日志不含旧地址或旧凭据明文

#### Scenario: 旧格式升级后配置线路即恢复

- **GIVEN** 上一场景
- **WHEN** 客户端提交一条新线路（含 key）并 `resync: true`，网关返回 `owned_by: "claude"` 的模型
- **THEN** provider 列表含 `dsh-magpie-connector-claude`；旧 `baseUrl` 字段在设置文件中不再出现；旧固定凭据引用仍未被解析或删除

### Requirement: 线路测速资源接口

插件 SHALL 注册只读资源 `GET /api/dsh-magpie-connector/latency`，返回 `{lines: [{id, ms}]}`。`lines` 只包含当前已保存且地址可解析的线路，每条线路最多一条记录；`ms` 为毫秒整数（600ms 内完成建连）或 null（600ms 内未完成）。响应 SHALL NOT 含凭据、请求头或线路地址。该资源 SHALL 只处理 `GET`；其它方法 SHALL 不进入 latency 处理、由连接层返回 404，且不发起任何连接。测试通过断言注册的 `methods` 恰为 `['GET']`、且 POST 未到达处理器/未产生连接来覆盖这一契约（404 本身由连接层产生）。

#### Scenario: 响应形状与 GET-only

- **GIVEN** 两条已保存且有可解析地址的线路、一条已保存但地址为空的线路
- **WHEN** 客户端 `GET /api/dsh-magpie-connector/latency`，然后 `POST` 同一路径
- **THEN** `GET` 返回 200，`lines` 恰有两条记录且每条的 `ms` 为整数或 null；`POST` 返回 404，且请求前后都没有新增 TCP 连接

#### Scenario: 空地址线路不出现在响应中

- **GIVEN** 一条已保存但地址为空字符串的线路
- **WHEN** 客户端 `GET /api/dsh-magpie-connector/latency`
- **THEN** 响应状态为 200，`lines` 为空数组，且没有产生任何 TCP 连接

### Requirement: 线路测速生命周期

测量 SHALL 并行发起、单条截止 ≤600ms、使用单调时钟并保证非负毫秒值（DNS 解析时间计入）。同一时刻 SHALL 最多只有一组测量：并发 `GET` SHALL 共享同一次测量结果。测量结果 SHALL NOT 持久化、SHALL NOT 写入 settings、SHALL NOT 改变 `activeLineId` 或自动选择的探测缓存。插件 dispose 时 SHALL 中止进行中的测量、释放 socket，且 dispose 之后 SHALL NOT 再发起连接。

#### Scenario: 并发 GET 共享一次测量

- **GIVEN** 两条可解析地址的线路，测量被 mock 延迟
- **WHEN** 两个 `GET latency` 并发发出
- **THEN** 每条线路只出现一次 TCP 连接尝试；两次响应状态都是 200 且 `lines` 相同

#### Scenario: dispose 中止悬挂测量

- **GIVEN** 一条线路的地址不响应，测量仍在进行
- **WHEN** 插件 dispose，然后再次请求 `GET latency` 或直接调用控制器的 `read()`
- **THEN** 进行中的测量被中止且 socket 被释放；dispose 完成后不再出现新的连接尝试或响应写入；dispose 后的读取直接返回空结果且不建连

#### Scenario: 测速不写设置也不改变线路选择

- **GIVEN** settings.json 内容为 S，`activeLineId` 为线路 1
- **WHEN** 完成一次 `GET latency` 测量，随后发起一次需要选择线路的操作
- **THEN** settings.json 字节仍为 S、`activeLineId` 不变，且该操作的选择仍按「自动选择规则」重新探测，不复用测速结果

### Requirement: 侧边栏额度定时刷新

插件 host 设置 SHALL 提供 `sidebarRefreshMinutes` 整数分钟：缺失时按 `5` 处理，`0` 表示关闭定时刷新，合法范围 `0–1440`，非整数或越界写入 SHALL 返回 400 且设置不变。设置页 SHALL 提供对应的分钟输入（`0` = 关闭）。开启时，侧栏额度卡 SHALL 按该间隔静默刷新卡片：发送与卡头刷新按钮相同的全量刷新（`POST cards {all:true}`），因为网关的 `GET cards` 只返回它上次读到的缓存、不会向上游重读；定时刷新 SHALL NOT 只发 `GET cards` 当作刷新。刷新失败 SHALL 保留旧读数、不显示错误且不影响其他功能；页面隐藏时到期 SHALL 不刷新，恢复可见时 SHALL 补读一次（`GET cards`）。

#### Scenario: 默认五分钟

- **GIVEN** 设置中没有 `sidebarRefreshMinutes`
- **WHEN** 读取设置页
- **THEN** 返回的 `sidebarRefreshMinutes` 为 `5`；侧栏卡片在 5 分钟后定时刷新一次（发出 `POST cards {all:true}`）

#### Scenario: 关闭定时刷新

- **GIVEN** `sidebarRefreshMinutes` 为 `0`
- **WHEN** 等待超过 5 分钟且用户不操作
- **THEN** 侧栏卡片没有发出额外的 `GET cards` 或 `POST cards`，行为与手动读取一致

#### Scenario: 修改间隔立即生效

- **GIVEN** 当前间隔为 5 分钟
- **WHEN** 用户把输入改为 `2` 并提交
- **THEN** 设置写入 `sidebarRefreshMinutes: 2`；侧栏下一个定时刷新发生在 2 分钟后

#### Scenario: 非法输入被拒绝

- **GIVEN** 设置页显示定时刷新输入
- **WHEN** 提交 `1.5`、`-1`、`1441` 或非数字
- **THEN** host 返回 400 或界面回退到当前值，设置保持不变

#### Scenario: 页面隐藏时不刷新

- **GIVEN** 定时刷新间隔为 1 分钟，页面处于隐藏状态
- **WHEN** 到期
- **THEN** 客户端不发出 `GET cards` 或 `POST cards`；页面恢复可见后补读一次

#### Scenario: 定时刷新触发全量刷新

- **GIVEN** 定时刷新已开启，当前显示的读取时间为 T
- **WHEN** 定时触发
- **THEN** 客户端只发出一次 `POST cards {all:true}`，没有额外 `GET cards`，并显示刷新响应中的读数

#### Scenario: 定时刷新失败保留旧读数

- **GIVEN** 定时刷新已开启，网关 mock 对全量刷新返回 502
- **WHEN** 定时触发
- **THEN** 卡片读数与刷新前一致，不显示错误提示，也不影响展开/手动刷新等其它功能

### Requirement: 按网关归属注册 route

**归属键**：插件 SHALL 把网关目录中的每个模型归入一个归属键。`owned_by` 是不可信的网关数据，SHALL 先校验再使用：
- `owned_by` 为字符串，去首尾空白后长度 1–48，且转小写后匹配 `^[a-z0-9][a-z0-9._-]*$` 时，归属键为其小写形式；
- 其它情况（缺失、非字符串、空、超长、含其它字符）归属键为 `other`；网关原值转小写后恰为 `other` 的模型也归入 `other`。
- 例外：路由入口（见「路由入口识别」）的归属键固定为 `routing`，与其 `owned_by` 无关；其 `owned_by` SHALL NOT 参与归属键计算与归属准入。`routing` 不在已准入的 `knownOwners` 中时（名额已满被拒绝，或 route 冲突后撤回），路由入口 SHALL 改列在其 `owned_by` 按上述规则得到的归属 route 上（得到 `routing` 时用 `other`；该 route 已注册时），使升级前可用的路由入口不因名额而消失；`routing` 准入后即回到 `dsh-magpie-connector-routing`。不是路由入口、但按上述规则归属键或可见性键（`owned_by` 原值，缺失时为 id 首段）会是 `routing` 的普通模型，归属键与可见性键都 SHALL 改为 `other`，使 `routing` 只代表路由入口。

每个归属键对应 route `dsh-magpie-connector-<归属键>`。route 的 `listModels` SHALL 只列出「归属键等于本 route ∩ 可见集」中的模型，模型 id 保持网关原值，SHALL NOT 改写或加前缀。

**显示名**：route 的 `providerInfo().name` SHALL 只由归属键决定，与当前目录内容、模型顺序和原值大小写无关：归属键为 `other` 时为 `Magpie (Other)`，否则为 `Magpie (` + 归属键首字符大写、其余不变 + `)`。例如 `claude`→`Magpie (Claude)`、`codex`→`Magpie (Codex)`、`opencode-go`→`Magpie (Opencode-go)`、`deepseek`→`Magpie (Deepseek)`。因此 route 在启动时、目录为空时和归属下架后都有确定的显示名。

**provider 身份**：宿主要求 adapter 返回的每条模型信息的 `provider` 都等于被请求的 route。插件 SHALL 在 `listModels(route)`、`resolveModel(route, id)` 与 `prepareCall(route, id)` 返回的模型信息中，把 `provider` 设为被请求的 `route`；查找时 SHALL 按模型 id 在当前完整目录中查找，与请求的 route 无关。因此在任一本插件 route 上请求另一归属的模型 id，得到的能力（effort、上下文、输入模态、线协议）与在其所属 route 上请求一致，只有 `provider` 字段不同。目录中不存在的 id SHALL 返回 `{provider: <route>, id, name: id}` 形状的兜底信息。

插件 SHALL NOT 按模型 id 或显示名推测归属，SHALL NOT 输出 `displayGroup` 或其它非官方展示元数据。可见性与默认 effort 偏好 SHALL 继续以既有键（网关 `owned_by` 原值，缺失时为 id 首段；模型 id）保存与匹配；例外是路由入口的可见性键固定为 `routing`，以及上文非路由入口改用 `other`（见「按 provider 分组的模型可见性」）。

#### Scenario: 按 owned_by 分组且不按名字猜测

- **GIVEN** 网关返回 `{id:"claude/claude-opus-5-5", owned_by:"claude"}`、`{id:"custom/claude-looking", display_name:"Claude Looking", owned_by:"codex"}`、`{id:"opencode-go/kimi-k3", owned_by:"opencode-go"}`、`{id:"x/gpt-lookalike"}`（无 owned_by）
- **WHEN** 目录同步后读取原版宿主 `session/modelCatalog`
- **THEN** `groups` 恰含 4 组：id `dsh-magpie-connector-claude` / name `Magpie (Claude)` 含 `claude/claude-opus-5-5`；`-codex` / `Magpie (Codex)` 含 `custom/claude-looking`；`-opencode-go` / `Magpie (Opencode-go)` 含 `opencode-go/kimi-k3`；`-other` / `Magpie (Other)` 含 `x/gpt-lookalike`；`failures` 为空

#### Scenario: 不可信或大小写不同的 owned_by

- **GIVEN** 网关返回 `owned_by` 依次为 `"Claude"`、`"claude"`、`"a b"`、`""`、`"OTHER"`、`"x".repeat(49)`、`"<img src=x>"`、`123` 的八个模型
- **WHEN** 目录同步
- **THEN** 前两个归入 `dsh-magpie-connector-claude`，显示名为 `Magpie (Claude)`，且交换两者在目录中的顺序后显示名不变；其余六个归入 `dsh-magpie-connector-other`；provider 列表中每个本插件 route id 都匹配 `^dsh-magpie-connector-[a-z0-9][a-z0-9._-]{0,47}$`，任何 route 显示名都不含 `<`、空格以外的原始网关字符串

#### Scenario: 返回的 provider 等于被请求的 route

- **GIVEN** 原版宿主 `ctx.llm`（真实 `@deepseek-ai/dsh-llm`）注册了本插件；目录含 `{id:"claude/claude-opus-5-5", owned_by:"claude", reasoning_levels:["low","high"]}` 与 `{id:"codex/gpt-6.1-sol", owned_by:"codex"}`，同步后两个 route 都已注册
- **WHEN** 经宿主直接调用：`listModels("dsh-magpie-connector-claude")`；`resolveModelInfo` 与 `prepareCall` 各以 (`-claude`, `claude/claude-opus-5-5`)、(`-codex`, `claude/claude-opus-5-5`)、(`-claude`, `nope/x`) 调用
- **THEN** 都不抛 `INVALID_CATALOG` / `INVALID_MODEL_INFO`；`listModels` 每个元素的 `provider` 为 `dsh-magpie-connector-claude`；每个 `resolveModelInfo` 结果的 `provider` 与每个 `prepareCall` 结果的 `config.provider` 都等于调用时的 route；两个 route 上解析 `claude/claude-opus-5-5` 的 effort id 都为 `["low","high"]`；`nope/x` 的解析结果为 `{provider: "dsh-magpie-connector-claude", id: "nope/x", name: "nope/x"}`

#### Scenario: 可见性与 effort 在归属 route 上保持

- **GIVEN** 网关模型 `{id:"m/a", owned_by:"Claude"}`、`{id:"m/b", owned_by:"claude"}`；可见性保存了 `{"Claude": ["m/a"], "claude": []}`；`m/a` 保存了默认 effort `high`（且在其 `reasoning_levels` 中）
- **WHEN** 列举 `dsh-magpie-connector-claude`，并解析 `m/a`
- **THEN** 列举结果恰为 `m/a`（`m/b` 被其自身键 `claude` 的空白名单隐藏）；`m/a` 的 `reasoning.defaultEffort` 为 `high`；已保存的可见性对象不变

#### Scenario: other 组内保留各自的可见性键

- **GIVEN** 网关模型 `{id:"p/a", owned_by:"a b"}`（非法归属）与 `{id:"q/b"}`（缺失归属）；可见性保存了 `{"a b": [], "q": ["q/b"]}`
- **WHEN** 列举 `dsh-magpie-connector-other`
- **THEN** 两个模型都归入该 route；列举结果恰为 `q/b`（`p/a` 被其原值键 `a b` 的空白名单隐藏，`q/b` 按 id 首段键 `q` 可见）

#### Scenario: 原版宿主即可看到分组

- **GIVEN** 本仓库依赖中的原版 `@deepseek-ai/dsh-api-session-controller` 0.2.0-rc.2（未打 `model-display.patch`）与上述网关目录
- **WHEN** 用其 `buildModelCatalog` 生成目录
- **THEN** `groups` 中出现 `Magpie (Claude)`、`Magpie (Codex)` 等独立分组；插件 `listModels` / `resolveModel` 的任何返回值都不含 `displayGroup` 键

#### Scenario: 路由入口归入 routing 而不随首个成员换组

- **GIVEN** 网关返回 `{id:"group/cheap-first", display_name:"便宜优先", owned_by:"opencode-go"}`、`{id:"auto/kimi-k3", display_name:"Kimi K3", owned_by:"opencode-go"}`、`{id:"opencode-go/kimi-k3", owned_by:"opencode-go"}`、`{id:"claude/claude-fable-5-2", owned_by:"claude"}`；之后网关把 `group/cheap-first` 的 `owned_by` 改为 `claude` 再同步一次
- **WHEN** 每次同步后读取原版宿主 `session/modelCatalog`
- **THEN** 两次都有组 `dsh-magpie-connector-routing` / `Magpie (Routing)`，恰含 `group/cheap-first` 与 `auto/kimi-k3`；`Magpie (Opencode-go)` 恰含 `opencode-go/kimi-k3`；`Magpie (Claude)` 恰含 `claude/claude-fable-5-2`；显示名为网关 `display_name` 原值，没有附加后缀

#### Scenario: 首次安装只有路由入口

- **GIVEN** 首次安装、`knownOwners` 为空，网关目录只有 `{id:"group/ds", owned_by:"opencode-go"}`
- **WHEN** 首次目录同步
- **THEN** `knownOwners` 为 `["routing"]`；provider 列表中本插件 route 恰为 `dsh-magpie-connector-routing`，其列举含 `group/ds`

#### Scenario: 名为 routing 的普通模型归入 other

- **GIVEN** 网关返回 `{id:"routing/foo", owned_by:"routing"}` 与 `{id:"routing/bar"}`（无 owned_by）
- **WHEN** 目录同步后列举模型并读取设置
- **THEN** 两者都在 `Magpie (Other)` 中，不在 `Magpie (Routing)` 中；设置响应中两者位于 `provider: "other"` 的组，都没有 `routingKind`；`knownOwners` 不含 `routing`

#### Scenario: 旧会话保存的厂商 route 路由入口不再可用

- **GIVEN** 网关目录中 `group/ds` 的 `reasoning_levels` 为 `["low","high","max"]`；升级前某会话保存了 (`dsh-magpie-connector-opencode-go`, `group/ds`)，且 `group/ds` 保存了默认 effort `high`
- **WHEN** 升级后目录同步，宿主对该组合做模型可用性检查，再解析 (`dsh-magpie-connector-routing`, `group/ds`)
- **THEN** 前者不可用（`dsh-magpie-connector-opencode-go` 的列举不含 `group/ds`）；后者可用且 `reasoning.defaultEffort` 仍为 `high`

### Requirement: 原生回放身份跨 route 稳定

插件写入 assistant 消息 `replayState` 的 pi-ai 回放身份（envelope `response.provider` 与 pi-ai `Model.provider`）SHALL 是与 DSH route 无关的固定传输身份 `dsh-magpie-connector`，SHALL NOT 使用归属 route id。该值只用于 pi-ai 内部判断「同一模型」，SHALL NOT 作为 LLM route 注册。

恢复历史 assistant 消息时，插件 SHALL 在以下条件全部满足时才恢复原生回放元数据（推理签名、加密推理、text/thought signature）：
- 消息的 DSH 来源 `source.provider` 是本插件的归属 route（匹配 `^dsh-magpie-connector-[a-z0-9][a-z0-9._-]{0,47}$`）；
- envelope 的 `kind`、`version`、`response.provider`（等于固定传输身份）、`response.model`（等于 `source.model`）及逐块 hash 校验全部通过（既有规则）。

满足时，恢复后的 pi-ai 消息 provider SHALL 为固定传输身份，使同一模型 id 在任一本插件 route 上续聊都被 pi-ai 视为同模型。来源不是本插件归属 route、或任一校验失败时，SHALL 按既有规则退化为不带签名的普通历史（视为外来模型），不抛错、不中止请求。宿主已按 adapter 归属剥离其它 adapter 写入的 `replayState`，插件 SHALL NOT 绕过该剥离。

#### Scenario: 归属 route 上续聊保留推理元数据

- **GIVEN** 在 `dsh-magpie-connector-codex` 上用 Responses 模型 `codex/gpt-6.1-sol` 完成一轮，网关返回含 `encrypted_content: "opaque-encrypted-reasoning"` 的 reasoning 项与一次工具调用；宿主把该轮记录为 `source.provider = "dsh-magpie-connector-codex"`
- **WHEN** 追加工具结果，在同一 route 上发起下一轮；随后重建 runtime 与 adapter（模拟重启），再发起一轮
- **THEN** 两次后续 `POST /v1/responses` 的 `input` 都含该 reasoning 项且 `encrypted_content` 为 `opaque-encrypted-reasoning`，并含 `function_call` 与对应 `function_call_output`（call_id 一致）

#### Scenario: 跨本插件 route 续聊仍视为同模型

- **GIVEN** 上一场景的历史消息（来源 `dsh-magpie-connector-codex`）；`knownOwners` 含 `other`，`dsh-magpie-connector-other` 已注册
- **WHEN** 经宿主 `ctx.llm.prepareCall({provider: "dsh-magpie-connector-other", model: "codex/gpt-6.1-sol"})` 直接调度下一轮（该模型不在 other 组列表中，GUI 不会提供此选择；本场景只验证插件的回放判定）
- **THEN** 请求 `input` 仍含 `encrypted_content` 为 `opaque-encrypted-reasoning` 的 reasoning 项

#### Scenario: 篡改或外来回放退化为普通历史

- **GIVEN** 三条历史 assistant 消息：来源 `dsh-magpie-connector-codex` 但 envelope `response.provider` 被改为 `dsh-magpie-connector-codex`；来源 `dsh-magpie-connector-codex` 但第一块文本被改动（hash 不符）；来源 `dsh-magpie-connector`（已退役 route）且 envelope 合法
- **WHEN** 分别以 `codex/gpt-6.1-sol` 在 `dsh-magpie-connector-codex` 上发起下一轮
- **THEN** 三个请求都发出且不报错；请求中都不含 `encrypted_content`，文本内容按普通历史出现

### Requirement: 归属 route 持久

插件 SHALL 把见过的归属键保存在设置的 `knownOwners`：去重数组，顺序为最近一次成功目录同步的分组顺序（见下文「分组顺序」），元素满足归属键规则（小写、1–48 字符、`^[a-z0-9][a-z0-9._-]*$`），最多 32 个。

**加载校验**：插件启动时 SHALL 在注册任何 route、解析任何凭据、发起任何网络请求之前校验 `knownOwners`：缺失视为空数组；不是数组、元素不是合法归属键、含重复或超过 32 个时，整个 `knownOwners` 视为空数组（不做部分修复），设置响应 SHALL 报告 `knownOwnersReset: true`，插件 SHALL NOT 为此改写设置文件，直到下一次合法的 `knownOwners` 写入。`knownOwners` 的异常 SHALL NOT 影响线路、凭据与偏好的加载。

**写入边界**：所有设置写入（线路保存、pending 标记、偏好保存、归属追加）SHALL 经由同一个同步写入函数：以当前内存设置中的已知字段为基底（未知字段如旧版 `baseUrl` 不写回），只覆盖本次修改的字段，原子写盘，保留 `lines`、`visibleModels`、`defaultEfforts`、`credentialUpdatePending`、`knownOwners` 中未修改者。写入函数 SHALL 是同步的（单次调用内不 await），因此任意两次写入不会交错，也不需要跨 await 的锁。线路保存在 await 凭据操作期间若发生归属追加，线路保存的最终写入 SHALL 以写入时刻的内存设置为基底，不得用 await 之前取得的旧快照覆盖 `knownOwners`。任何设置写入或归属追加 SHALL NOT 等待目录同步完成；目录同步 SHALL NOT 等待设置请求完成。

**注册**：
- 启动时 `knownOwners` 非空 → SHALL 立即以其对应 route 集合调用一次 `registerAdapter`；为空 → 不注册，等首个归属出现再注册（宿主拒绝空集合注册）。
- 首次 `registerAdapter` 抛错时（含被其它 adapter 占用而抛 `DUPLICATE_ADAPTER`、以及宿主通知监听器抛 `INVARIANT`），插件 SHALL 视为不可恢复的启动失败：SHALL NOT 重试注册，SHALL NOT 再调用 `registerAdapter` / `replace`，SHALL NOT 改写 `knownOwners`；设置路由照常可用，设置响应 SHALL 报告 `routeRegistrationError`（含宿主错误 code 与首个冲突 route id，不含 key），模型目录同步仍可进行但不发布 route。用户排除冲突后需重启 Host 恢复。设置页 SHALL 在同步状态区域显示该错误与「需重启 Host」的说明，即使目录同步成功也显示。
- 已有句柄后，`replace` 抛 `DUPLICATE_ADAPTER` / `INVALID_ADAPTER` 时宿主未改变 route 集合；`replace` 抛 `INVARIANT` 时宿主已提交新集合。

**归属追加与发布**（目录同步成功、且仍是当前代且未 dispose 时）：
1. 按目录中首次出现顺序收集新归属键，其中 `routing`（见「按网关归属注册 route」）排在本次新归属的最前面，依次准入直至 `knownOwners` 满 32 个；超出者不准入，设置响应报告 `ownerLimitReached: true` 与被拒绝列表。
2. 先提交目录（已注册 route 立即可列举到新目录）。
3. 以「当前 `knownOwners` + 新归属」为集合，按「分组顺序」排序；结果与当前 `knownOwners`（含顺序）不同时写入设置。写入失败 → 不扩大 route 集合、不改变顺序，设置响应 `lastSyncErrorKind` 为 `settings`，转第 4 步只用原集合（原顺序）发布。
4. 发布：已有句柄时以（写入成功则扩大后、否则原有的）完整集合调用 `replace`；还没有句柄且集合非空、且未处于启动失败状态时调用 `registerAdapter`（失败按上一条「首次 `registerAdapter` 抛错」处理）。目录有变化而 route 集合不变时也 SHALL 调用 `replace`，使已打开的选择器收到 `llm/adapters-updated`。
5. `replace` 抛 `DUPLICATE_ADAPTER` / `INVALID_ADAPTER` → 从 `knownOwners` 撤回本次新增并写回；随后以原集合再 `replace` 一次以发布目录变化。撤回写入失败时，设置响应 SHALL 报告 `lastSyncErrorKind: registration` 与冲突 route id，内存中的 `knownOwners` 仍撤回；下次启动若因该持久归属冲突，按「首次 `registerAdapter` 抛错」处理。`replace` 抛 `INVARIANT` → 视为已提交，不撤回。
**分组顺序**：Magpie 是分组顺序的唯一来源（其供应商顺序与路由组顺序体现在 `/models` 的返回顺序中）。每次目录同步成功后，顺序 SHALL 为：本次目录中每个模型实际列入的归属（`routing` 未准入时路由入口按其回退归属计；未准入的归属不参与）按首次出现排列，其后是本次目录中没有出现的已知归属，保持它们原来的相对顺序。路由注册顺序（宿主选择器的分组顺序）与设置页模型分组顺序 SHALL 都取 `knownOwners` 的这一顺序；插件 SHALL NOT 另外把 `routing` 或任何归属固定置顶，设置页客户端 SHALL 按 host 给出的分组顺序渲染。仅顺序变化也 SHALL 经 `replace` 发布，使选择器无需重启 Host 即重排；设置页「刷新模型列表」即是一次目录同步。准入优先级（`routing` 先准入）只决定名额，不决定位置。宿主自身的分组规则（如 DeepSeek 分组置顶、空组隐藏）不在插件控制范围内。
- dispose 后（含首次注册之前 dispose），晚到的同步结果 SHALL NOT 写入设置、SHALL NOT 调用 `registerAdapter` / `replace`。
- 归属键从目录中消失时，对应 route SHALL 保留注册（列举为空，宿主隐藏空组），SHALL NOT 从 `knownOwners` 删除。删除线路、切换线路、禁用插件都 SHALL NOT 清空 `knownOwners`。`ownerLimitReached` 只在不再有被拒绝的归属键时清除；清空 `knownOwners` 需用户手动编辑设置文件，README 说明这会使保存在被移除 route 上的选择失效。

**启动可用性边界**：注册 route 只保证 route 身份存在（宿主不报 `NO_ADAPTER`）。目录只在内存中，首次同步完成前该 route 列举为空，宿主的选择器与提交前的模型可用性检查会把已保存的选择视为暂不可用，直到同步完成并发布；这是预期行为，插件 SHALL NOT 为此持久化目录。

#### Scenario: 重启后 route 身份在同步前即存在

- **GIVEN** `knownOwners` 为 `["claude","codex"]`，网关 `/models` 挂起不响应
- **WHEN** 插件启动，然后在网关返回前经宿主 `listProviders()` 与 `resolveModelInfo("dsh-magpie-connector-claude", "claude/claude-opus-5-5")` 查询
- **THEN** provider 列表中本插件 route 恰为 `dsh-magpie-connector-claude`（name `Magpie (Claude)`）与 `dsh-magpie-connector-codex`（name `Magpie (Codex)`）；解析不抛 `NO_ADAPTER`，返回兜底信息；`listModels` 两个 route 均为空数组

#### Scenario: 首次安装在同步前不注册 route

- **GIVEN** 设置中没有 `knownOwners`，线路已配置，网关 `/models` 挂起不响应
- **WHEN** 插件启动
- **THEN** 插件不抛错，provider 列表中没有任何 id 以 `dsh-magpie-connector` 开头的 route；`GET /api/dsh-magpie-connector/settings` 返回 200

#### Scenario: 首次配置经设置请求同步出归属后注册

- **GIVEN** 首次安装，没有线路，有一个 `llm/adapters-updated` 监听器；网关对 `/models` 返回 `owned_by` 为 `claude` 的模型
- **WHEN** 客户端提交第一条线路（含 key）并带 `resync: true`，在 5 秒内等待该 HTTP 响应
- **THEN** 响应在 5 秒内返回 200；设置文件 `knownOwners` 为 `["claude"]` 且含该线路；监听器收到事件；provider 列表中本插件 route 恰为 `dsh-magpie-connector-claude`

#### Scenario: resync 发现新归属不自锁

- **GIVEN** `knownOwners` 为 `["claude"]`，网关目录新增 `owned_by: "deepseek"` 的模型
- **WHEN** 客户端提交 `{resync: true}`；同时另一次后台目录同步已在等待网关响应
- **THEN** 两者都在 5 秒内完成，HTTP 响应为 200；`knownOwners` 为 `["claude","deepseek"]`（不重复）；provider 列表含 `dsh-magpie-connector-deepseek`

#### Scenario: 新归属被持久并发布

- **GIVEN** `knownOwners` 为 `["claude"]`，有一个 `llm/adapters-updated` 监听器
- **WHEN** 目录同步返回 `owned_by` 为 `claude` 与 `deepseek` 的模型
- **THEN** 设置文件的 `knownOwners` 为 `["claude","deepseek"]`；监听器收到事件；随后 provider 列表含 `dsh-magpie-connector-deepseek`

#### Scenario: 保存 knownOwners 失败时仍发布已有 route 的目录变化

- **GIVEN** `knownOwners` 为 `["claude"]`，`dsh-magpie-connector-claude` 当前列出 `claude/a`；有一个 `llm/adapters-updated` 监听器；设置文件写入会失败
- **WHEN** 目录同步返回 `claude/a`、`claude/b`（owned_by claude）与 `deepseek/x`（owned_by deepseek）；之后写入恢复，再同步一次
- **THEN** 第一次之后：监听器收到事件；原版宿主 `buildModelCatalog` 的 `Magpie (Claude)` 组含 `claude/a`、`claude/b`；provider 列表不含 `dsh-magpie-connector-deepseek`；设置响应 `lastSyncErrorKind` 为 `settings`。第二次之后注册了 `dsh-magpie-connector-deepseek`

#### Scenario: replace 冲突时撤回追加并发布目录

- **GIVEN** `knownOwners` 为 `["claude"]`（已注册）；另一个 adapter 已注册 route `dsh-magpie-connector-deepseek`
- **WHEN** 目录同步返回 `claude/b`（新模型，owned_by claude）与 `deepseek/x`（owned_by deepseek）
- **THEN** 本插件仍只拥有 `dsh-magpie-connector-claude` 且其列举含 `claude/b`；设置文件 `knownOwners` 为 `["claude"]`；设置响应 `lastSyncErrorKind` 为 `registration` 且错误含 `dsh-magpie-connector-deepseek`

#### Scenario: 撤回写入失败时下次启动按启动失败处理

- **GIVEN** 上一场景，但撤回 `knownOwners` 的写入也失败，文件保留 `["claude","deepseek"]`；冲突 adapter 仍在
- **WHEN** 重启插件
- **THEN** 首次 `registerAdapter` 抛 `DUPLICATE_ADAPTER` 后插件不再注册或 replace；provider 列表中本插件没有任何 route；`GET /api/dsh-magpie-connector/settings` 返回 200 且 `routeRegistrationError.code` 为 `DUPLICATE_ADAPTER`、route 为 `dsh-magpie-connector-deepseek`；渲染设置页时同步状态区域显示该错误与需重启 Host 的说明；`knownOwners` 文件字节不变

#### Scenario: 首次注册 INVARIANT 不当作成功

- **GIVEN** 真实 Cordis 与 `@deepseek-ai/dsh-llm`；一个 `llm/adapters-updated` 监听器抛 code 为 `INVARIANT` 的错误；`knownOwners` 为 `["claude"]`
- **WHEN** 插件启动，随后一次目录同步返回新归属 `codex`，然后 dispose 插件 context
- **THEN** 插件启动不抛出到 Cordis；设置响应 `routeRegistrationError.code` 为 `INVARIANT` 且含需重启 Host 的说明；同步后不调用 `registerAdapter` / `replace`（宿主中不出现 `dsh-magpie-connector-codex`），`knownOwners` 仍为 `["claude"]`；dispose 不抛未处理错误，dispose 后宿主中仍有滞留的 `dsh-magpie-connector-claude`（预期，Host 重启前无法撤销），且插件不再发起网关请求、不再写入设置

#### Scenario: 线路保存期间的归属追加不被覆盖

- **GIVEN** `knownOwners` 为 `["claude"]`；一次线路保存已写入 `credentialUpdatePending` 标记并正在等待 credentials `set`
- **WHEN** 此时后台目录同步发现新归属 `deepseek` 并写入；随后凭据写入完成、线路保存写入最终设置；然后再保存一次偏好；最后重建 runtime
- **THEN** 最终设置文件同时含新线路、新偏好与 `knownOwners: ["claude","deepseek"]`，不含 `credentialUpdatePending`；若在凭据写入期间重建 runtime，文件同时保留 `credentialUpdatePending` 与 `knownOwners: ["claude","deepseek"]`

#### Scenario: 非法 knownOwners 被整体重置且不影响连接

- **GIVEN** 设置文件 `knownOwners` 依次为 `"claude"`、`["Claude"]`、`["claude","claude"]`、33 个合法键、`["a b"]` 之一，线路与偏好合法
- **WHEN** 插件启动，读取设置
- **THEN** 启动时不调用 `registerAdapter`；设置响应 `knownOwnersReset` 为 `true`，`lines` 正常返回；设置文件字节在首次同步写入前不变；首次同步成功后 `knownOwners` 被写为合法数组并注册对应 route

#### Scenario: 归属下架后 route 保留

- **GIVEN** `knownOwners` 为 `["claude","deepseek"]`
- **WHEN** 目录同步只返回 `claude` 模型
- **THEN** `dsh-magpie-connector-deepseek` 仍在 provider 列表中（name `Magpie (Deepseek)`）且列举为空；`knownOwners` 不变；模型目录 `groups` 中没有 `Magpie (Deepseek)`

#### Scenario: 归属上限按出现顺序截断

- **GIVEN** `knownOwners` 已有 30 个
- **WHEN** 目录同步按顺序返回新归属 `za`、`zb`、`zc` 的模型；之后网关不再返回 `zc`，再同步一次
- **THEN** 第一次后 `knownOwners` 为 `za`、`zb` 加原 30 个（按分组顺序，目录中出现的在前）共 32 个，注册其 route；不注册 `dsh-magpie-connector-zc`，任何 route 都不列出 `zc` 的模型；设置响应 `ownerLimitReached` 为 `true`、被拒绝列表为 `["zc"]`；第二次后 `ownerLimitReached` 为 `false`

#### Scenario: routing 在同一次同步中优先准入

- **GIVEN** `knownOwners` 已有 31 个且不含 `routing`
- **WHEN** 目录同步按顺序返回新归属 `zz` 的模型和 `group/ds`（`owned_by: "opencode-go"`）
- **THEN** `knownOwners` 的第一项为 `routing`（其后 31 项保持原顺序），达到 32 个并注册 `dsh-magpie-connector-routing`，其列举含 `group/ds`；`zz` 不准入，设置响应 `ownerLimitReached` 为 `true`、被拒绝列表为 `["zz"]`

#### Scenario: 首次同步时 knownOwners 按网关目录顺序

- **GIVEN** 首次安装、`knownOwners` 为空
- **WHEN** 目录同步按顺序返回 `claude/a`（`owned_by: "claude"`）与 `group/ds`
- **THEN** `knownOwners` 恰为 `["claude","routing"]`

#### Scenario: 分组顺序跟随网关目录，选择器与设置页同序

- **GIVEN** `knownOwners` 为 `["opencode-go","claude"]`
- **WHEN** 目录同步按顺序返回 `group/ds`（`owned_by: "opencode-go"`）、`claude/claude-fable-5-2`、`opencode-go/kimi-k3`
- **THEN** `knownOwners` 为 `["routing","claude","opencode-go"]`；宿主 provider 列表中本插件 route 依次为 `-routing`、`-claude`、`-opencode-go`；设置响应 `groups` 的 provider 依次为 `routing`、`claude`、`opencode-go`

#### Scenario: 网关调整顺序后刷新模型列表即重排，无需重启

- **GIVEN** 目录为 `group/ds`、`claude/a`、`codex/b`，本插件 route 依次为 routing、claude、codex
- **WHEN** 网关目录改为 `codex/b`、`claude/a`、`group/ds`，用户在设置页点「刷新模型列表」（`resync: true`）
- **THEN** 不重启 Host，route 依次为 codex、claude、routing；设置页分组同序；`knownOwners` 为 `["codex","claude","routing"]`

#### Scenario: 目录中暂缺的已知归属保留在后

- **GIVEN** `knownOwners` 为 `["deepseek","claude","routing","opencode-go"]`
- **WHEN** 目录依次列出路由入口、`claude` 与未准入归属 `zz` 的模型
- **THEN** 顺序为 `["routing","claude","deepseek","opencode-go"]`；若 `routing` 不在 `knownOwners` 中，路由入口按其回退归属计位置

#### Scenario: 名额已满时 routing 被拒绝并报告

- **GIVEN** `knownOwners` 已有 32 个且不含 `routing`
- **WHEN** 目录同步返回 `group/ds`
- **GIVEN** 补充：这 32 个中含 `opencode-go`（升级前已持久的厂商归属）
- **THEN** 不注册 `dsh-magpie-connector-routing`；`group/ds` 仍可用，列在 `dsh-magpie-connector-opencode-go` 上，不出现在其它 route；设置响应 `ownerLimitReached` 为 `true`、被拒绝列表为 `["routing"]`

#### Scenario: routing route 被占用时 replace 冲突

- **GIVEN** `knownOwners` 为 `["claude"]`（已注册）；另一个 adapter 已注册 route `dsh-magpie-connector-routing`
- **WHEN** 目录同步返回 `claude/a` 与 `group/ds`（`owned_by: "opencode-go"`，不在 `knownOwners` 中）
- **THEN** 本插件仍只拥有 `dsh-magpie-connector-claude`，其列举含 `claude/a`；任何 route 都不列出 `group/ds`（其原厂商 route 未注册）；设置文件 `knownOwners` 为 `["claude"]`；设置响应 `lastSyncErrorKind` 为 `registration` 且错误含 `dsh-magpie-connector-routing`

#### Scenario: replace 冲突撤回后路由入口留在已注册的原厂商 route

- **GIVEN** `knownOwners` 为 `["claude"]`（已注册）；另一个 adapter 已注册 route `dsh-magpie-connector-routing`
- **WHEN** 目录同步返回 `claude/a` 与 `group/mix`（`owned_by: "claude"`）
- **THEN** `dsh-magpie-connector-claude` 的列举为 `claude/a` 与 `group/mix`；不在任何其它 route 上；设置文件 `knownOwners` 仍为 `["claude"]`；设置响应 `lastSyncErrorKind` 为 `registration`

### Requirement: 路由入口识别
网关目录中 id 以 `group/` 或 `auto/` 开头的条目 SHALL 视为路由入口；`auto/` 与 `group/auto-` 开头的为自动组，其余为自定义组。前缀比较区分大小写（`Group/x` 不是路由入口）。插件 SHALL 只依据 id 前缀识别，SHALL NOT 依据 `display_name`、`magpie_label` 或其它标签文字判断。设置响应中路由入口的模型行 SHALL 带 `routingKind`（`auto` 或 `custom`），普通模型行 SHALL NOT 带该字段。

#### Scenario: 按前缀识别与分类
- **GIVEN** 网关返回 `group/ds`、`group/auto-kimi-k3`、`auto/glm-5`、`opencode-go/x`（`display_name: "Routing group X"`, `magpie_label: "routing group"`）
- **WHEN** 目录同步后读取设置
- **THEN** `group/ds` 的 `routingKind` 为 `custom`，`group/auto-kimi-k3` 与 `auto/glm-5` 为 `auto`，三者在 `provider: "routing"` 组；`opencode-go/x` 没有 `routingKind`，在 `opencode-go` 组

### Requirement: 路由入口原样透传
选择路由入口发起生成时，请求的 `model` SHALL 为网关原始 id；插件 SHALL NOT 把路由入口替换为任一成员模型，SHALL NOT 自行选择账号；默认 effort 按「DSH 侧默认 effort」下发，并按该模型线协议的既有 effort 字段发送。

#### Scenario: 透传 id 与 effort
- **GIVEN** 网关目录中 `group/cheap-first` 的 `native_endpoints` 为 `[]`（因此走 Chat Completions），`reasoning_levels` 为 `["low","high","max"]`；用户为它保存了默认 effort `high`
- **WHEN** 经原版宿主在 `dsh-magpie-connector-routing` 上选择 `group/cheap-first`、不另选 effort，发起一轮生成（宿主按 `reasoning.defaultEffort` 决定本轮 effort）
- **THEN** 网关收到的 `POST /v1/chat/completions` 请求体 `model` 为 `group/cheap-first`，`reasoning_effort` 为 `high`

### Requirement: 侧边栏多账号分段

同一 `provider` 在本次卡片结果中有两张及以上卡片时，侧边栏常驻卡的收起形态、展开明细与侧栏收起时的浮层 SHALL 只显示一次该上游名称（卡片 `name`，缺失时 `provider`）并附账号数（中文「N 个账号」，英文「N accounts」），随后按网关顺序列出每张卡片。每张卡片 SHALL 以账号标识代替原来的上游名称位置：账号标识为卡片的 `user`；`user` 缺失或为空时为按组内顺序的「账号 N」（英文「Account N」，N 从 1 起）；有 `plan` 时附在账号标识之后。收起形态中，每个账号先占一行（账号标识与 `plan`），其下再显示窗口行；只有账号标识可以截断（截断时在 `title` 给出全文），`plan`、窗口名、到期时间与读数 SHALL 完整显示，不截断、不相互重叠。组内每个账号都恰好显示同一个窗口名（且回退状态相同）时，该窗口名 SHALL 只在组标题中以括号显示一次（如 `Codex (7 days)`「4 个账号」），各账号的窗口行不再重复窗口名；否则窗口名留在各账号的窗口行上。展开明细与浮层中账号标识为段落标题。

账号标识之下的窗口选择、窗口行、重置时间、读数、进度条、回退与失败显示 SHALL 与单账号时的规则相同，SHALL NOT 因分段减少显示的窗口或重置时间。只有一张卡片的上游 SHALL 保持原有渲染，不显示账号数或账号标识。插件 SHALL NOT 显示多账号的分配方式。

#### Scenario: 同一上游多账号分段
- **GIVEN** 网关依次返回 `{provider:"codex", name:"Codex", user:"a@example.com", plan:"prolite", windows:[{name:"7 days", used:3, resetsAt:<11/25 17:17>}]}`、`{provider:"claude", name:"Claude Code", windows:[{name:"7 days", used:20}]}`、`{provider:"codex", name:"Codex", user:"b@example.com", plan:"free", windows:[{name:"30 days", used:0, resetsAt:<12/20 16:04>}]}`；`sidebarWindows` 为 `["weekly"]`
- **WHEN** 渲染常驻卡（收起），再展开
- **THEN** 收起时依次为：`Codex` 组标题含「2 个账号」且不含窗口名（两账号窗口不同）；`a@example.com` 与 `prolite` 一行，其下 `7 days`、`11/25 17:17`、`3%` 与进度条；`b@example.com` 与 `free` 一行，其下 `30 days`（回退）、`12/20 16:04`、`0%` 与进度条；然后是 `Claude Code (7 days)` 单行且没有账号标识或账号数
- **AND** 展开后 `Codex` 只作为组标题出现一次，两段的段落标题分别为 `a@example.com` 与 `b@example.com`，各自列出自己的全部窗口；`Claude Code` 段落不变

#### Scenario: 多账号且勾选多个档位
- **GIVEN** 两张 `provider:"claude"`、`name:"Claude Code"` 卡片，`user` 分别为 `a@example.com`（`plan:"max"`）与 `b@example.com`，各有 `5 hours` 与 `7 days` 窗口；`sidebarWindows` 为 `["fiveHour","weekly"]`
- **WHEN** 渲染常驻卡
- **THEN** 先是组标题 `Claude Code`「2 个账号」；然后 `a@example.com` 与 `max` 一行，其下 `5 hours`、`7 days` 两行各带到期时间、读数与进度条；然后 `b@example.com` 一行，其下同样两行

#### Scenario: 组内一个账号失败、一个只有余额
- **GIVEN** 两张 `provider:"deepseek"` 卡片：`{user:"a", error:"HTTP 502"}` 与 `{user:"b", balance:"¥42.50"}`
- **WHEN** 渲染常驻卡，再展开
- **THEN** 收起时组标题「2 个账号」下，`a` 行显示「读取失败」且没有百分比与进度条，`b` 行显示 `¥42.50` 且没有进度条；展开后 `a` 段显示 `HTTP 502`，`b` 段显示余额

#### Scenario: 侧栏收起时浮层也分段
- **GIVEN** 「同一上游多账号分段」的卡片，`wide` 为 `false`
- **WHEN** 点击 Magpie icon 打开浮层
- **THEN** 浮层内 `Codex` 组标题只出现一次并含「2 个账号」，两段的段落标题为 `a@example.com` 与 `b@example.com`

#### Scenario: 多账号缺少 user
- **GIVEN** 三张 `provider:"codex"` 卡片，`user` 依次缺失、为 `"  "`、为 `c@example.com`，各有 `7 days` 窗口
- **WHEN** 渲染常驻卡
- **THEN** 账号标识依次为「账号 1」「账号 2」「c@example.com」；渲染文本不出现 `undefined`；渲染过程中没有 React 重复 key 警告

#### Scenario: 账号标识过长时截断
- **GIVEN** 两张 codex 卡片，其中一张 `user` 为 60 个字符
- **WHEN** 渲染常驻卡
- **THEN** 该账号标识元素（`[data-dmg-sidebar-account]`）的 `title` 为完整的 60 字符 `user`，且带 `dmg-sidebar-account` 类；插件样式表中 `.dmg-sidebar-account` 声明 `text-overflow:ellipsis` 与 `min-width:0`

#### Scenario: 组内同一窗口时窗口名提到组标题
- **GIVEN** 四张 `provider:"codex"`、`name:"Codex"` 卡片，`plan` 均为 `self_serve_business_prolite`，各只有 `7 days` 窗口；`sidebarWindows` 为 `["weekly"]`
- **WHEN** 渲染常驻卡
- **THEN** 组标题为 `Codex`、`(7 days)`、「4 个账号」；四个账号行各显示账号标识与完整的 `self_serve_business_prolite`，其下窗口行显示到期时间与读数但不含 `7 days`

#### Scenario: 只有账号标识可截断
- **WHEN** 读取插件样式表
- **THEN** `.dmg-sidebar-plan`、`.dmg-sidebar-expiry`、`.dmg-sidebar-pct` 都声明 `flex:none` 且 `.dmg-sidebar-plan` 不含 `ellipsis`；`.dmg-sidebar-account` 声明 `text-overflow:ellipsis` 与 `min-width:0`

### Requirement: 侧边栏进度条只对百分比读数绘制

侧边栏展开明细与浮层 SHALL NOT 列出读数为网关 `display` 文本的窗口（如 Codex 的 `Image generation` `Unknown`），这类窗口只在设置页用量卡片中显示；「无限」窗口照常列出。带有限 `used` 又带 `display` 的窗口同样按文字读数处理：可作为收起形态的档位行显示，但不列入展开明细与浮层。侧边栏常驻卡与展开明细中，一个窗口的读数显示为「无限」或网关 `display` 文本时，SHALL NOT 为该窗口绘制进度条，也 SHALL NOT 把它当作数字读数参与「读数最高的窗口」回退选择；它仍可作为最后一级的 `display`/「无限」回退显示文字。只有读数显示为 `used` 百分比的窗口才绘制进度条，读数颜色（`data-level`）同理。勾选档位的匹配规则不变：带有限 `used` 的窗口即使同时带 `display`，仍按窗口名匹配为该档位行，只是显示 `display` 文本且没有进度条。

#### Scenario: 文字读数不画进度条
- **GIVEN** `codex` 卡片窗口为 `{name:"7 days", used:3}` 与 `{name:"Image generation", used:0, display:"Unknown"}`
- **WHEN** 渲染侧栏展开明细
- **THEN** 明细只列出 `7 days` 一行，显示 `3%` 并有一条进度条；渲染文本中没有 `Image generation` 与 `Unknown`

#### Scenario: 档位窗口带 display 时仍是档位行
- **GIVEN** `codex` 卡片只有 `{name:"7 days", used:20, display:"约 20%"}`，`sidebarWindows` 为 `["weekly"]`
- **WHEN** 渲染常驻卡
- **THEN** 该行为档位行 `Codex (7 days)`（窗口名没有回退说明 `title`），读数为 `约 20%`，没有进度条，读数元素没有 `data-level`

#### Scenario: 文字读数不参与回退选择
- **GIVEN** `codex` 卡片只有 `{name:"30 days", used:0}` 与 `{name:"Image generation", used:50, display:"Unknown"}`，`sidebarWindows` 为 `["weekly"]`
- **WHEN** 渲染常驻卡
- **THEN** 回退行为 `(30 days)` 与 `0%`，不是 `Image generation`

### Requirement: 生图能力检测

插件 SHALL 提供按需的生图能力检测，结果按线路给出。检测 SHALL 只在设置页的「生图」区块请求时运行，SHALL NOT 由目录同步、生成、卡片读写或插件启动触发。

每条已保存线路的检测结果 SHALL 是以下之一：
- `available`：线路完整、接入方式为直连，且一次 `GET {API 根}/models?kind=image` 返回 2xx，并至少含一个生图模型；同时给出模型列表，每项含 `id` 与是否支持编辑（`edit`）；
- `none`：同样的请求返回 2xx，但没有生图模型；
- `access`：线路的接入方式为 Cloudflare Access；SHALL NOT 发出任何请求；
- `incomplete`：线路不完整；SHALL NOT 发出任何请求；
- `error`：请求失败（非 2xx、3xx、超时、不可达或响应不是合法 JSON），附带脱敏后的原因。

#### Scenario: 能生图的直连线路

- **GIVEN** 完整的直连线路 L1；网关 mock 对 `GET /v1/models?kind=image` 返回 `{data:[{id:"codex/gpt-image-2",kind:"image",modalities:{input:["text"],output:["image"]},supported_endpoint_types:["image-generation"]}]}`
- **WHEN** 设置页请求生图能力检测
- **THEN** L1 的结果为 `available`，模型为 `[{id:"codex/gpt-image-2", edit:false}]`；网关 mock 恰好收到 1 个请求，即 `GET /v1/models?kind=image`，并带 L1 自己的 bearer

#### Scenario: Access 与不完整线路不发请求

- **GIVEN** 一条 Cloudflare Access 线路（完整）和一条缺 key 的直连线路
- **WHEN** 设置页请求生图能力检测
- **THEN** 两条线路的结果分别为 `access` 和 `incomplete`；两条线路的 origin 都收到 0 个请求

#### Scenario: 检测不触发其它副作用

- **GIVEN** 线路 1 是生效线路，线路 2 是另一条完整直连线路
- **WHEN** 设置页请求生图能力检测
- **THEN** 两条线路各收到 1 个 `GET /v1/models?kind=image`，没有其它请求；生效线路仍为线路 1；没有发生目录同步，已注册的 route 不变

#### Scenario: 无生图模型与失败

- **GIVEN** 直连线路 A 返回只含聊天模型的列表，直连线路 B 返回 500，错误文本里反射了 B 的 key
- **WHEN** 设置页请求生图能力检测
- **THEN** A 为 `none`；B 为 `error`，原因中出现 `[redacted]`，不出现 B 的 key 原文

### Requirement: 生图条目判定

在 `GET /models?kind=image` 的响应中，一个条目 SHALL 被认定为生图模型，当且仅当它的 id 为非空字符串，且 `kind` 为 `image` 或 `modalities.output` 含 `image`。该模型的 `edit` SHALL 为真，当且仅当 `supported_endpoint_types` 含 `image-edit`，或者 `modalities.input` 含 `image`。

#### Scenario: 按声明字段判定

- **GIVEN** 响应含 `{id:"a",kind:"image",supported_endpoint_types:["image-generation","image-edit"]}`、`{id:"b",modalities:{input:["text","image"],output:["image"]}}`、`{id:"c",modalities:{output:["text"]}}`、`{id:"",kind:"image"}`
- **WHEN** 解析该响应
- **THEN** 生图模型恰为 `a`（edit 为真）和 `b`（edit 为真）

### Requirement: 生图检测的并发、缓存与脱敏

每条线路的检测 SHALL 带超时，SHALL 互不阻塞；同一时刻同一线路 SHALL 至多有一次检测在进行。结果 MAY 缓存，但线路的地址、接入方式或 key 变化后缓存 SHALL 失效，用户显式刷新时 SHALL 重新检测。结果与错误原因 SHALL 按「网关连接与凭据」的规则脱敏。

#### Scenario: key 变化后重新检测

- **GIVEN** 直连线路 L1 已检测并缓存为 `available`
- **WHEN** 用户为 L1 保存新 key 后再次读取检测结果（未显式刷新）
- **THEN** L1 origin 收到一次新的 `GET /v1/models?kind=image`，带新 key

#### Scenario: 并发读取只检测一次

- **WHEN** 设置页对同一组线路同时发出两次检测读取
- **THEN** 每条完整直连线路的 origin 只收到 1 个请求

### Requirement: 生图交接区块

插件设置页 SHALL 提供「生图」区块，用来帮助用户手动配置第三方生图插件。插件 SHALL NOT 读写任何其它插件的设置或凭据，SHALL NOT 检测其它插件是否已安装，也 SHALL NOT 代理任何 `/images/*` 请求。

区块 SHALL 按线路展示检测结果。对 `available` 的线路，区块 SHALL 提供「复制 Base URL」（复制该线路已保存的 API 根）、「复制 Key」（见「复制线路 Key」）和逐个模型的「复制模型 id」。区块 SHALL 说明：在生图插件里选 OpenAI 兼容，粘贴 Base URL 和 Key 即可，模型可以留空，由网关决定默认模型。对 `access` 的线路，区块 SHALL 说明第三方客户端无法直接使用这条线路，SHALL NOT 提供任何复制入口。对其它结果，区块 SHALL 只显示状态，不提供复制入口。区块 SHALL 提供刷新入口。

#### Scenario: 可生图线路的复制入口

- **GIVEN** 线路 L1 的结果为 `available`，线路 L2 的结果为 `access`
- **WHEN** 用户打开设置页的「生图」区块
- **THEN** L1 一行有「复制 Base URL」「复制 Key」以及每个模型的「复制模型 id」；L2 一行没有任何复制按钮，并显示第三方客户端不可直接使用的说明

#### Scenario: 复制 Base URL 不经过 host

- **WHEN** 用户点击 L1 的「复制 Base URL」
- **THEN** 剪贴板内容等于 L1 已保存的 API 根，且这一步不产生新的插件路由请求

### Requirement: 复制线路 Key

插件 SHALL 提供一个只接受 POST 的路由，请求体只含 `lineId`。仅当该线路已保存、完整、接入方式为直连，且其 key 可以解析时，响应体 SHALL 为 `{key}`，带 `Cache-Control: no-store`。其它情况一律 SHALL 拒绝，错误中不得含任何凭据：请求体字段多余或缺失、线路不存在、线路不完整、Access 线路。该路由 SHALL NOT 返回 Access 凭据，SHALL NOT 记录 key，也 SHALL NOT 向网关发起任何请求。

客户端 SHALL 只在用户点击「复制 Key」时调用该路由。拿到 key 后，客户端 SHALL 直接写入剪贴板，SHALL NOT 渲染到界面，SHALL NOT 存入任何状态、缓存或存储。写入剪贴板失败时，客户端 SHALL 提示失败，SHALL NOT 改为显示 key。

#### Scenario: 复制直连线路的 key

- **GIVEN** 完整的直连线路 `a1b2c3d4`，key 为 `mk-test-123`
- **WHEN** 客户端以 `{lineId:"a1b2c3d4"}` 调用复制 Key 路由
- **THEN** 响应为 200 `{key:"mk-test-123"}`，带 `Cache-Control: no-store`；插件日志与设置文件中不出现 `mk-test-123`；所有网关 origin 收到 0 个请求

#### Scenario: Access 与非法请求被拒绝

- **WHEN** 分别以 Access 线路的 id、未知 id、`{lineId:"a1b2c3d4", field:"accessClientSecret"}`、GET 方法调用复制 Key 路由
- **THEN** 四次调用都被拒绝，响应中不含任何线路的 key 或 Access 值

#### Scenario: 设置读取仍不回显

- **GIVEN** 用户刚通过复制 Key 路由拿过 `a1b2c3d4` 的 key
- **WHEN** 读取设置并请求生图能力检测
- **THEN** 两个响应中都不出现 `mk-test-123`
