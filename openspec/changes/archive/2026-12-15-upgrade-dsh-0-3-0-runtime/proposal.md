# ohmydsh 整体迁移到 DSH 0.3.0-rc.1

## Why

当前组合固定在 `0.2.2-rc.1`。Magpie PR #21 面向 0.3，单独引入会与当前宿主冲突。`0.2.2-rc.5` 已移除 Pet 依赖的 `drainChildren`，因此直接迁移至 `0.3.0-rc.1`，集中验证子会话生命周期、权限和数据恢复。

## What Changes

- 同一变更内先在旧宿主独立验收 btw 1.4.7。随后将 DSH、官方 provider、better-sidebar 0.34.1、Magpie 适配、其余本地包和锁文件作为一批切换。保持自动更新关闭。
- **BREAKING** 对齐 Node `^24.22.3 || >=26.13.1`、Cordis 4.2、React 19 和 0.3 的 Host、客户端、会话与工具 API。更新启动器和 noPet 停止流程。
- **BREAKING** 迁移 AUTO 允许路由读取、裁判与协作身份核验、Pet 单个子会话释放及浏览器鉴权。无法证明身份、权限或释放结果时拒绝相应操作。
- 显式关闭 `locus-base` 与 `dsh-pet-executor` 的补丁工具。Web 搜索固定 DeepSeek Search API，接受个性化推荐默认值，保留 session-id-copy。
- 按用户选择，默认不安装订阅 provider 及其 sandbox shim，延后 Cockpit 桥接和两个配套 shim。保留原 pin、源码和用户数据。保留独立验证仍需要的 connection-webserver。image-gen 设置页若失效则暂时禁用并向上游反馈。
- **BREAKING** 旧宿主可能拒读 0.3 新增的会话事件。切换前必须通过离线恢复演练。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `auto-model-routing` 明确允许路由的实时来源和读取失败时的退化规则。
- `dsh-memex-evaluation` 用创建窗口、精确对象、父会话和委派来源的组合证据替代已删除的 owner 查询。
- `dsh-collab` 在普通入口、托管入口和冷邀请中排除 `/side`，保留普通分叉。
- `pet-locus-collaboration` 限定单个子会话释放的成功条件，禁止 Locus 主会话使用补丁工具。

## Impact

涉及 `dsh.yaml`、工具链、启动器、依赖锁、插件、preset、patch 和部署文档。沿用 `staged-upgrade-execution` 与 `runtime-api-migration` 的分阶段验收及回滚要求。只在隔离环境验证候选。生产部署、重启、镜像合并和商店发布分别处理。
