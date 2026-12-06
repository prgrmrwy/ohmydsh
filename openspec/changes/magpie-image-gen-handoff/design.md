# Design

## Context

动机见 proposal.md。当前约束：

- `src/host/transport.ts:26-36`：`GET /models` 在白名单内，但 `QUERY_RULES` 没有它的条目，所以任何 query 都会被拒绝。所有请求都在 `GatewayTransport.request` 里校验 origin、路径和 query，并且不跟随重定向。
- `src/host/runtime.ts`：`resolveLine` 解析单条线路的地址、接入方式和凭据，`lineCheck` 是「对非生效线路发一次 `GET /models`」的现成先例，自带准入、单飞和超时（`CHECK_TIMEOUT_MS` 5s）。脱敏用 `runtime.redact`。
- `src/host/routes.ts`：插件路由都挂在 `connection.fetch` 的 `/api/dsh-magpie-connector/*` 下，鉴权和同源由 DSH 宿主负责；写操作（`reset`）单独注册为只接受 POST 的路由。
- 网关事实（yetone/magpie `internal/gateway/gateway.go` 的 `listKinds` / `drawerObjects`）：`?kind=image` 只返回生图条目，条目带 `kind:"image"`、`modalities`、`supported_endpoint_types`；实测一条直连线路返回 `codex/gpt-image-2`。

## Goals / Non-Goals

**Goals:**
- 检测和复制都是用户在设置页主动发起的，平时零网络开销。
- 复制 Key 的暴露面限制在一次点击、一条直连线路、一个 `no-store` 响应内。

**Non-Goals:**
- 不在聊天目录里展示或过滤生图模型（默认 `/models` 本来就不含）。
- 不记住用户上次复制了什么，也不显示「已配置到 image-gen」之类的状态。

## Decisions

1. **检测复用线路检查的形状，不复用生效线路的操作。** 新增 `runtime.imageLines(refresh)`：对每条已保存线路调用 `resolveLine`，不完整的记 `incomplete`，Access 线路记 `access`，都不发请求；完整的直连线路并行发 `transport.request(identity,'GET','/models?kind=image')`，超时沿用 `CHECK_TIMEOUT_MS`。不走 `beginOperation`，因为那会把请求钉在生效线路上，还会参与换代。备选方案是对生效线路只查一次，但用户想知道的恰恰是「哪条线路能生图」，不一定是聊天正在用的那条，所以排除。
2. **缓存按身份指纹失效。** 缓存键为 `lineId + baseUrl + accessMode + 内存中 key 的 sha256 前缀`，TTL 5 分钟，同一键同时只跑一次检测（in-flight Promise 复用）。key 变了指纹就变，不需要额外订阅凭据事件。`refresh:true` 跳过缓存。
3. **query 规则只放行 `kind=image`。** `QUERY_RULES['GET /models'] = {allowed:['kind'], required:[]}`，另加值校验：只能有一个 `kind`，且值恰为 `image`。为此在规则上增加可选字段 `values`，这样不会放开 `kind=all` 一类会扩大返回面的值。目录同步仍用无 query 的路径，有测试锁住。
4. **路由。**
   - `GET|POST /api/dsh-magpie-connector/image-lines`：GET 读取（命中缓存，必要时检测），POST `{refresh:true}` 强制重测，形状校验和其它资源一致。响应 `{lines:[{lineId, status, models?, reason?}]}`，不含 baseUrl（客户端已从设置响应拿到）。
   - `POST /api/dsh-magpie-connector/line-key`：单独注册，只接受 POST，与 `reset` 同级。请求体严格为 `{lineId}`。用 `resolveLine` 判定完整、直连，再 `credentials.resolve` 出 key，响应头带 `no-store`。错误统一走 `runtime.redact`，错误文本只用固定代码（`MAGPIE_LINE_KEY_UNAVAILABLE` 等），不拼接任何值。
   - 备选方案是把 key 放进设置响应的展开字段，但这样每次设置读取都会携带 key，排除。
5. **客户端。** 在 `SettingsPage.ts` 里，`ImagePreference` 之后新增 `ImageGenHandoff` 区块。区块挂载时 GET 一次，刷新按钮 POST。复制统一用 `navigator.clipboard.writeText`，按钮状态在「已复制」「失败」之间切换，持续 2 秒。复制 Key 的 key 只存在于点击回调的局部变量中。文案进 `locales.ts`，中英双语。

## Risks / Trade-offs

- **key 出现在浏览器内存和剪贴板里**：这是用户明确接受的取舍。缓解措施：只在点击时获取，响应带 `no-store`，不渲染，Access 线路排除。剪贴板管理器可能留存 key，这超出插件的控制范围，界面文案里会提醒。
- **`?kind=image` 是 Magpie 私有约定**：网关升级后若改了语义，检测会降级为 `none` 或 `error`，复制入口随之消失，不会出错地复制。规则只放行 `image` 一个值，网关的变化不会扩大传输面。
- **多线路并行检测**：最多 5 条线路，各发一个 GET，只读、无费用，可以接受。
- **dsh.yaml 信任面说明**需要同步更新为「key 仅在复制 Key 时回传浏览器」，否则文档与实现不一致。
