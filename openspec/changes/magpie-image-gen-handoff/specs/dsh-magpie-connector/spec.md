# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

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
