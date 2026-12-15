# Proposal

## Why

升级到 DSH 0.3 时，`dsh-cockpit-bridge` 0.6.5 不注入 0.3 新拆出的 `uiSession.sessionStatus` 服务，隔离验收中不发送官方状态快照，因此 0.3 默认配置停用了 bridge 与两个配套 shim。dsh-cockpit 已发布 [bridge 0.7.0](https://github.com/prgrmrwy/dsh-cockpit/releases/tag/dsh-cockpit-bridge-v0.7.0)，在隔离的 0.3 环境中不改写官方脚本即可上报运行、完成未读和切回清除三个阶段，可以恢复这三项。

## What Changes

- `dsh.yaml`：bridge pin 改为 0.7.0 的 GitHub Release tarball，重新启用 bridge、`cockpit-worktree-open-shim`、`cockpit-memex-browse-shim`，更新三项说明与注释。
- 双语 README：恢复三项的列表条目，去掉“0.3 默认不安装驾驶舱”的说明。
- 两个 shim 的双语 README：安装示例按宿主版本区分，DSH 0.3 用 bridge 0.7.0，0.2 用 0.6.5。
- 订阅 provider 及其 sandbox shim 仍保持停用。

## Capabilities

### New Capabilities

（无）

### Modified Capabilities

（无。仅恢复部署组合，两个 shim 既有的服务契约和行为不变。）

## Impact

- 部署：重新物化后 Web profile 从 22 个 bundle 变为 25 个。
- 兼容：bridge 0.7.0 只支持 DSH 0.3。仍在 0.2 的机器不应使用本清单的 bridge pin。
- 镜像：两个 shim 的版本不变，镜像只同步 README，不会打新 tag。
- 生产部署、停机和重启另行授权。
