# Tasks

## 1. 清单与文档

- [x] 1.1 `dsh.yaml`：bridge spec 改为 0.7.0 Release URL，version 0.7.0，更新说明与 SHA256；三项 `enabled: true`；删除 0.3 暂缓注释。
- [x] 1.2 双语 README 恢复三项条目与独立仓库分组，去掉停用说明。
- [x] 1.3 两个 shim 的双语 README 安装示例按宿主版本区分 bridge 0.7.0 与 0.6.5。

## 2. 隔离验收

- [x] 2.1 精确候选提交的独立检出，用正式 Release URL 全新构建两次，第二次零变化，25 个唯一 bundle，bridge 字节与 Release 附件一致。
- [x] 2.2 旧 27 项组合（订阅 0.9.12、bridge 0.6.5）物化到新清单两次，核对订阅两项移除、bridge 升到 0.7.0、合成账号文件不变。
- [x] 2.3 在全新 profile 上运行不改写官方脚本的三阶段浏览器实测，另做 shim 诊断轮。
- [x] 2.4 根 `npm test`、`npm run check:artifacts`、OpenSpec 严格校验。

## 3. 收尾

- [x] 3.1 复审通过后经 `ws-merge` 合入本地 main 并推送，归档本 change，再归档 dsh-cockpit 的 `support-dsh-030-bridge-status`。
