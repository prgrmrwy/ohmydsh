# Design

## Context

见 proposal.md。bridge 0.7.0 的修复、发布与 0.3 隔离验收记录在 dsh-cockpit 的 change `support-dsh-030-bridge-status`。本仓库只改 pin、启用状态和文档，不改两个 shim 的源码与版本。

## Goals / Non-Goals

**Goals:**
- 用正式 Release URL 恢复三项，连续两次构建零变化。
- 从 22 项默认组合和旧 27 项组合两条路径都能物化到预期的 25 项。

**Non-Goals:**
- 不恢复订阅 provider 与其 sandbox shim。
- 不支持 0.2 宿主使用本清单的 bridge pin。
- 不部署、不重启日常环境。

## Decisions

1. **pin 用 GitHub Release tarball 的完整 URL，说明里记录 tarball SHA256。** 沿用 0.6.x 的固定方式。发布前实测用的是本地 `file:` 路径，正式 URL 的幂等性需要在本次重新验证。
2. **回滚为停用三项。** 0.6.5 在 0.3 上不上报状态，不能作为 0.3 的回退版本。
3. **两个 shim 的 README 只改安装示例。** 版本号不变，镜像同步后不会触发发布。

## Risks / Trade-offs

- [Release URL 与本地 `file:` 路径在 sync 中的记录方式不同，可能不幂等] → 用正式 URL 全新构建两次并核对第二次零变化。
- [旧部署升级路径遗留依赖] → 用含 0.6.5 与订阅 0.9.12 的旧组合 profile 物化到新清单，逐项核对 bundle、依赖与安装目录。
