# Proposal

## Why

在会话里生图要另装 `dsh-image-gen`，并在它的设置页手填 Base URL、Key 和模型。用户不知道哪条 Magpie 线路能生图，也拿不到生图模型名：Magpie 的 `GET /v1/models` 默认只列聊天模型，必须带 `?kind=image` 才返回生图模型。这些信息都在本连接器手里（issue prgrmrwy/dsh-magpie-connector#14）。

本连接器与 image-gen 保持解耦：不写 image-gen 的设置或凭据，不检测它是否安装，也不代理生图请求。连接器只在自己的设置页把「能生图的线路、Base URL、Key、生图模型 id」摆出来，供用户复制粘贴。image-gen 已允许模型留空（shanliuling/dsh-image-gen#173），因此最小配置只需要 Base URL 和 Key。

## What Changes

- 传输层允许 `GET /models` 携带唯一的 query `kind=image`；其它 query 组合仍在发出前拒绝。
- 新增「生图能力检测」：设置页按需对每条完整的直连线路发一次只读的 `GET /models?kind=image`（只带该线路自己的 key），按返回的 `kind:"image"` / `modalities.output` 含 `image` 判定线路能否生图，并列出生图模型 id。这是网络 hop 只落在生效线路 origin 这条约束的又一项按需例外。
- 设置页新增「生图」区块：逐线路显示能否生图；能生图的直连线路提供「复制 Base URL」「复制 Key」「复制模型 id」；附一句到 image-gen 设置页粘贴的说明。Cloudflare Access 线路标为第三方客户端不可直接使用，不提供任何复制入口，也不检测。
- **BREAKING（安全不变量收窄）**：新增一个只在用户点击时调用的 POST 路由，返回单条完整直连线路的 key 明文供写入剪贴板。这是「插件的任何 HTTP 响应不得包含 key 明文」的唯一例外；Access 凭据仍然永不返回，key 仍不进日志、设置文件和其它响应。
- 不做：写 image-gen 配置、代理 `/images/*`、修改 Magpie 网关、聊天目录变更（默认 `/models` 不含生图模型）。

## Capabilities

### New Capabilities

（无）

### Modified Capabilities

- `dsh-magpie-connector`：放宽「只读与传输边界」以允许 `GET /models?kind=image` 和生图能力检测例外；放宽「网关连接与凭据」的 key 不回显规则，仅限显式复制 Key 路由；新增生图能力检测、生图交接区块、复制线路 Key 三项要求。

## Impact

- 代码：`packages/dsh-magpie-connector/src/host/transport.ts`（query 规则）、`src/host/runtime.ts`（检测与 key 读取）、`src/host/routes.ts`（两条新路由）、`src/client/SettingsPage.ts` 与 `locales.ts`（生图区块）、对应测试。
- 版本：`packages/dsh-magpie-connector` 升 minor（0.8.0），`dsh.yaml` 的 pin 与信任面说明同步更新。
- 外部依赖：仅依赖 Magpie 已有的 `?kind=image` 约定；Magpie 与 image-gen 均无需改动。
