# Changelog

## 0.3.0 — 2026-12-13

- 运行体兼容范围改为 `>=0.3.0-rc.1 <0.4.0-0`。使用 DSH 0.2 的用户请保留上一版本。

## 0.2.2 — 2026-11-02

- 仓库内包目录与 manifest 条目改名为 npm 包名 `dsh-session-id-copy`（此前目录/条目为 `session-title-copy`，与 npm 名不一致）。
- README 首屏改为 markdown 图片并更新英文界面图，商店详情页可直接渲染。

## 0.2.1 — 2026-10-30

- 内容与 0.2.0 相同。npm 要求包在 registry 上已存在才能绑定 Trusted Publisher，所以 0.2.0 由维护者本机手动首发；本版用于验证 GitHub Actions 的 OIDC 自动发布，从此版本起 npm 包由 CI 带 provenance 发布，发布时不再需要人工验证码。

## 0.2.0 — 2026-10-30

- 独立发布与商店上架：npm 包名改为 `dsh-session-id-copy`，独立镜像 `prgrmrwy/dsh-session-id-copy`；`dsh.yaml` 条目 id 与源码目录仍为 `session-title-copy`，运行时行为不变。
- 补齐发布元数据（author / repository / homepage / bugs / keywords）、`prepare` 与 `prepack`、随包 `docs/`、`screenshots.json` 和 CHANGELOG；新增包内 `release.yml`（npm Trusted Publishing OIDC + GitHub Release 附 npm 同版 tgz）。
- 内部标识随包名调整：cordis 插件名、client bundle id、DOM 标记改为 `dsh-session-id-copy` 前缀。
- README 补齐独立安装/升级/移除命令、Archify 架构图、边界与来源说明。

## 0.1.2 — 2026-09-02

- 修复 toast 对比度：背景色误用了不存在的 `--dsw-alias-bg-elevated`（回退到固定深色），与官方主题文字色 `--dsw-alias-label-primary` 在明亮主题下构成「深底 + 深字」。改为官方 theme-adaptive 的 `--dsw-alias-bg-overlay`（明/暗主题各自的浮层底色）+ `--dsw-alias-label-primary`，并补 `--dsw-alias-border-l2` 描边；明暗两种主题下保持可读。新增回归断言防止再次混用固定色与主题 token。

## 0.1.1 — 2026-09-01

- 实机反馈修订（openspec change `session-title-id-badge`）：交互从「点击标题复制」改为「标题右侧 6 位 ID 徽标」——标题**恢复官方原样**（disabled、cursor default，不再移除/拦截），不为面包屑导航控件引入点击语义。
- 徽标：显示当前 session id 去 `session-` 前缀后的前 6 位（如 `session-9af69be9-…` → `9af69b`），hover pointer + 底色，tooltip 展示完整 id；点击复制**完整**当前 session id + 「会话 ID 已复制」瞬态提示。
- 插入点：官方 titleCluster 内面包屑 nav 之后（`insertBefore`），自有标记 `data-dsh-session-title-copy-badge`；`MutationObserver` + sessions 订阅 rAF 防抖 reconcile（存在即更新 / 缺失即创建+接线），标题区重建/会话切换幂等跟随；无标题区/结构未知清除残留徽标。
- 边界不变：祖先面包屑「点击打开」不动；DOM 结构知识单文件 `title-locator.ts`；定位失败/剪贴板拒绝安全降级；无 host 能力、无网络请求。

## 0.1.0 — 2026-09-01

- 首个版本：Web client 插件，对话区 header 当前会话标题点击复制当前 session id，hover 显示 pointer 指针 + 官方 crumb 悬停底色，复制成功显示瞬态「会话 ID 已复制」提示。
- 数据链路：订阅官方 `sessions` list store（`current` 为 id 真相源，与 dsh-cockpit-bridge 同 seam），无 host 端能力、无网络请求。
- 交互机制：移除标题 crumb 的 `disabled`（官方抑制事件）并在按钮上注册 capture 阶段 click 拦截 `stopPropagation()`，避免 React 委托的 `open(current)` 重新打开当前会话；`MutationObserver` + sessions 订阅挂 rAF 防抖 reconcile，幂等打标记（`data-dsh-session-title-copy`）。
- 边界：只改当前标题一个按钮，祖先面包屑「点击打开」行为不变；DOM 结构知识隔离于 `title-locator.ts`；定位失败/剪贴板拒绝安全降级。
- 对应 openspec change `session-title-copy`。
