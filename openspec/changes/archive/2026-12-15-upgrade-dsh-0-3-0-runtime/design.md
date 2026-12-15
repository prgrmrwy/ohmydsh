# Design

## Context

`dsh.yaml:5` 仍为 0.2.2-rc.1。0fa79220 已加入 worktree-session 0.1.2 的补丁路径检查，尚需在目标宿主实测。以下是 2026-12-13 发布物审计与实施决策，运行验收另记。现有 lean 环境的根测试在 Pet 的 Zod 类型检查中断，绕过构建的 24 个失败在基线也可复现。迁移前用独立依赖重新采样，不能把这些失败自动豁免。

## Goals / Non-Goals

保留日常 Web、Magpie、AUTO、Pet、协作、记忆、浏览器和 Worktree 能力。以同一组旧版与候选场景验证，明确记录获准的行为差异。跳过 rc.5，保持生产数据、自动更新开关和现有私有配置不变。不顺带升级无依赖关系的插件，不在此变更发布包或合并外部 PR。

## Decisions

### 1. 前置验收与原子切换

遵循 `staged-upgrade-execution`。先固定旧版能力和恢复点，再独立审查 btw 1.4.7 的发布物、网络、凭据与权限，在旧宿主验证后单独留回退点。之后在空白隔离环境验证裸 0.3，再叠加本地和远端组合。任一阶段失败只回退本阶段。0.3 候选统一修改 manifest、官方 skill-filesystem 和 mcp-client 的同版 pin 与完整性、依赖锁、Host 兼容运行体、声明和适配代码，禁止半套部署。

### 2. 工具链和插件审计

- npm `@deepseek-ai/dsh@0.3.0-rc.1` 要求 `^24.22.3 || >=26.13.1`。当前 Node v24.22.1 不满足。使用隔离的兼容 Node，统一根 engines、版本文件、bootstrap、Shell/Windows 入口及 CI。安装前的检查不能依赖尚未安装的模块。覆盖 24.22.1、24.22.3、25、26.13.0、26.13.1。
- 18 个本地包中 15 个声明 `<0.3.0-0`。逐包核对 peer、dev、runtime、版本、变更记录及 manifest。另查 collab-kernel 与两个 cockpit shim 的实际接线。迁移 native registry、Team 包名与工具、Session store/data、测试装配和移除的子路径。React 19 对齐 JSX 类型及外置依赖。Cordis 4.2 通过公开根标识访问根上下文，处理聚合错误，按官方发布物重建 noPet 模块清单并验证停止。
- Magpie 参考 [PR #21](https://github.com/prgrmrwy/dsh-magpie-connector/pull/21) 的 `440e3abb`，核对镜像差异。测试使用 settings-controller 的 `ModelController.catalog()`，验证 `resolveModelInfo` 失败、推理元数据和 `INVALID_TOOL_ARGUMENTS` 重试，避免手写简化目录掩盖回归。
- better-sidebar 0.34.1 随 0.3 切换。逐个验证所有启用的远端包，本轮排除 Cockpit 桥接和两个配套 shim。恢复前验证正式发布物在 0.3 上能上报运行、完成未读与清除，并复测两个 shim。image-gen 依赖旧设置注入点，实测设置读写和生图工具。设置页失效则 `enabled: false`，保留配置，记录可复现的上游 issue 和恢复条件。

### 3. 身份与生命周期

官方 `@deepseek-ai/dsh-subagent@0.3.0-rc.1` 的 `lib/types/types.d.ts:48–65` 限定 `dispose()` 只作用于该次 activation。`lib/types/index.d.ts:150–156` 的 `rootOf` 接受精确 live agent，返回树根。两项声明均需实际宿主验证。

- Pet 仅在新建时使用 `startActivation`，保存当次句柄。重启后通过 `listDescendants` 核对目录中的直接父和子身份，缺失或诊断异常时拒绝认领。禁止用旧 ID 重建。释放前由 Pet 复核精确父对象与实例，过期时不调用 dispose。访问模式变更先阻止并发唤醒，核实空闲和身份，等待目标释放，再确认 live 对象消失才提交 CAS。禁止用父级 `drainDescendants` 影响兄弟。冷恢复无法证明可单独释放且实例仍在时返回 `LOCUS_BUSY`。QA 解绑、取消、失败补偿和重启认领分别验证，缺少安全恢复路径时阻断上线。
- QA 和 Locus 追问需保留用户来源与下一轮排队语义。探测 `prompt` 的 queue 模式，投递前核对官方委派来源和直接父，验证受理消息 ID。`sendMessage` 会把消息作为智能体输入送入当前轮，不可替换。恢复投递返回的回执也不能用作释放句柄。无法等价投递或释放时阻断升级。
- Memex 展平 activation 参数。最小裁判父为树根，首请求前核对登记对象、当前树根、直接父 ID 和官方 subagent 来源。`rootOf` 无法单独证明直接父子关系，组合证据仍弱于旧 owner 查询。Collab 在分流前排除 `/side`，覆盖冷邀请、实时调用和最终检查。托管子会话核对官方委派来源及绑定的直接父，普通分叉保持原准入。缺证据时拒绝关联操作，日常无关请求不进入裁判门禁。
- AUTO 从 `allowedRoutes()` 读取实时许可，保留已有 captured 限制，移除对已删除事件的依赖。无效读取时首次路由按原顺序告警，已选路由重试时禁止发送。用真实 loop 核对主会话首步 effort、子任务首请求及撤权后重试。替换已移除的客户端定位 hook。

### 4. 工具、鉴权和默认值

- 用目标工具注册表验证作用域内可执行工具，分别覆盖原生和 PTC。两个 Pet preset 显式设置 `applyPatch: false`，Locus 主会话执行守卫同步拒绝 `apply_patch`。验证子会话只读和高权限组合、新 Team 工具、工作目录切换、跨根补丁和 symlink。
- host-browsing 与 Pet 通过官方受保护路由取得 owner Peer，使用官方入口 URL。WS 在升级时要求认证，让官方 Token 能登记连接并在撤销登录时关闭隧道。验证 iframe、SW、WS、索引、拒绝和服务不可用分支，避免泄露令牌。分别撤下 connection-webserver 与 sandbox shim 做对照，前者检查接线唯一和鉴权，后者检查订阅工具参数、权限与历史恢复。对照显示两者均有作用。保留 connection-webserver。用户本轮不安装订阅 provider，配套 shim 同时停用。保留既有账号文件，恢复前重新检查输入框、授权数据迁移及部署权限。保留文件观察、心跳和 session-id-copy，验证无重复接线。
- Web 搜索固定 `deepseek-search-api`，分别验证 DeepSeek 与 Magpie 路由、缺 key 提示及无意外 Messages 请求。保留个性化推荐默认行为。核对 `CONTENT_REFUSED` 分类。

本轮预览只用合成数据。托管 `ws prepare-preview` 会复制日常登录配置并共享记忆库，改用隔离副本的启动器和独立浏览器验证。比较从 27 项清理与全新安装后的精确加载集合、设置和请求，不接入日常 GUI。原定在 devbox 做精确提交验收。devbox 无法连接，经用户批准，本次改在本机无共享对象的独立检出执行，通用规则不变。

## Risks / Trade-offs

JSONL 版本号不变也可能包含旧版无法读取的 `action-cards/decision`、`team/mode`、`workspace-root/change`。SQLite 还可能出现 schema 迁移。先对离线副本保存一致快照、版本及校验值，用候选写入代表性事件，再在独立目录恢复旧版配置、会话和数据库并验证可读。失败时保留新版数据副本，恢复切换前完整快照和对应代码锁文件，明确切换后新增记录无法自动带回。不得直接让旧版打开已迁移的生产数据。生产切换需要另行授权。
