# Verify

## 上游发布

dsh-cockpit 提交 `e83a7117f98bc4d9666119ad7b319151227a6644` 发布 [`dsh-cockpit-bridge-v0.7.0`](https://github.com/prgrmrwy/dsh-cockpit/releases/tag/dsh-cockpit-bridge-v0.7.0)，附件 52618 B，sha256 `72de4ff583f94de20a20c797f7da0fee6ebddecb32ea00658d1b66d0d4510d21`。修复、打包与发布前的 0.3 隔离验收记录在其 change `support-dsh-030-bridge-status`。

## 隔离构建（2.1、2.2）

环境：`281d5ef1` 为首次构建、升级路径与浏览器实测的基线，`3fb4463a` 只缩短 bridge 说明，之后复构与复跑根测试。均为无共享对象的独立检出，Node 24.22.3，DSH 0.3.0-rc.1，合成 HOME 与 DSH_HOME，每个 profile 使用独立的 XDG 数据目录，构建命令设 `pnpm_config_ignore_scripts=true`。bridge spec 为正式 Release URL。

- 全新 profile：连续 `dsh build` 为 69→0。
- 旧组合：先用 `d89d4e78` 的清单构建 27 项组合（订阅 0.9.12、订阅 sandbox shim 0.2.0、bridge 0.6.5），写入订阅与旧 router 认证、订阅设置、驾驶舱设置共 4 个合成文件，再切到候选清单，连续构建为 3→0。
- 两个 profile 都是 25 个唯一 bundle、28 个直接依赖，bundle 顺序一致，等于旧 27 项去掉订阅 provider 与其 sandbox shim。这两项的依赖与安装目录均已移除。实装 bridge 为 0.7.0，包内全部文件与下载的 Release 附件逐字节一致。4 个合成文件内容与 0600 权限不变。
- 说明文字修正后，全新 profile 构建一次重新生成 `cordis.patch.yml` 的生成区（1 项），下一次构建无变化。

## 浏览器实测（2.3）

在全新 profile 上，Host 127.0.0.1:3246，合成 Magpie 网关 3247，驾驶舱替身 3248，只放行这三个回环端口，无真实 SSH、驾驶舱、账号或共享记忆库。

- **不改写轮**：宿主下发的拼接批次去除 `sourceURL`/`sourceMappingURL` 后，逐段匹配 Release 附件中的 bridge 客户端与官方 status 客户端，响应原样放行，改写数为 0。设置页无订阅入口，驾驶舱区块握手前显示未连接。hello 为 `{version: '0.7.0', protocolVersion: 2}`。真实 UI 下同一会话依次收到运行、完成未读、点回后的 `session-opened` 与清除快照，共 6 次 `status-snapshot`。两笔正文与两笔自动标题均 200，按进程身份停服后端口释放。
- **shim 诊断轮（单独记录）**：仅在官方 status 客户端挂观察器，bridge 批次原样。Worktree shim 经已安装注册点生成 Remote-SSH 编辑器 URI，Memex shim 单次 acquire 后两次得到就绪地址、设置页显示转发行，官方状态与桥接线路均经历三阶段。

## 仓库检查（2.4）

- 首轮根测试 815 项中 813 通过、1 跳过（需要 user systemd），1 项失败：bridge 说明超过 600 码点上限，已缩短后单独提交。
- 在 `3fb4463a` 的独立检出上复跑，815 项中 814 通过、1 跳过、0 失败。`npm run check:artifacts` 与 OpenSpec 严格校验通过。

## 未执行

生产部署、停机、重启。0.7.0 未在 DSH 0.2 宿主上实测。
