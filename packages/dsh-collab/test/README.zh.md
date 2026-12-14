# 隔离组件探针

[English](README.md) · 简体中文

包内 `npm test` 运行单测、独立 npm 打包和隔离同步副本测试。两组组件测试和官方 CLI 组合使用同一个已准备好的 DSH 0.3.0-rc.1 依赖图，需包含官方 Base 依赖，并使用兼容的 Node。升级期间的隔离前缀为 `spike/.upgrade030/bare`。

```sh
export DSH_COLLAB_DEPENDENCY_ROOT="$PWD/spike/.upgrade030/bare"
npm --workspace packages/dsh-collab run test:components
node packages/dsh-collab/test/official-composition.mjs
```

组件测试与复制的插件使用同一个运行体依赖图。官方 CLI 用临时空 bundle profile 显式装配组件，正常 SIGTERM 两次，核对重启前后的收据、服务 ID、台账字节和锁释放。会话与脚本模型均在本地，profile 不包含 Web 服务。

runner清空继承凭据，创建临时HOME/DSH_HOME，仅启动Node测试子进程与ScriptedAdapter；清理前验证临时目录真实父目录和前缀。不会读取用户会话、调用外部模型、启动完整DSH/webserver或使用日常profile。真实credentials后端可能生成fixture内部认证秘密，不打印或长期保留。

基础探针覆盖真实调用身份、busy/idle followup和JSONL落盘重读。Controller探针覆盖真实服务装配、P1切P2后新Context官方冷恢复、实际工具schema、相对文件路径及默认Bash cwd、read-only文件和Bash允许/拒绝、never审批拒绝审计。Bash不可用、超时或runner失败不算策略拒绝。

Worktree用例使用临时真实Git repo/worktree，将4个现有Worktree源码模块转译到fixture，在agent/created调用真实恢复及guard。它证明官方冷恢复发布时的组件hook，不代表完整Worktree插件HTTP/归档/reconciliation已装配。

## 0.2.0-rc.2 历史启停探针

`released-host-seams.mjs` 和两份旧依赖配方保留历史证据。旧版 CLI 使用单独的精确安装：

```sh
mkdir -p spike/collab-host
cp packages/dsh-collab/test/support/host-dependencies.json spike/collab-host/package.json
npm install --prefix "$PWD/spike/collab-host" --registry=https://registry.npmjs.org --ignore-scripts --no-audit --no-fund
npm --workspace packages/collab-kernel run build
node packages/dsh-collab/test/released-host-seams.mjs
```

测试直接运行原版官方bin及临时空bundle profile，不起webserver。native fixture只持有真实FileStore并注册Cordis disposer，不注册signal或终止timer。SIGTERM和5000ms全树关闭预算均来自官方profile-boot。budget用例在关停前将真实commit卡在fsync，外部15秒只负责测试失败清理，绝不算预算成功。正常关闭与预算到期都可能code0，所以额外检查close标记、锁、耗时与重开日志。预算耗尽与SIGKILL残锁先验证默认LOCKED；kernel-only模式下按ESRCH与精确实例ID解锁，`--consumer`模式不手工解锁，由下一次官方进程启动的生产插件按死亡证明自动清锁、写日志并重放。所有子进程收集退出，临时home核验后清理。这是任务1.3的kernel/Host接缝，不是未来dsh-collab包装器的最终集成验收。

`test:host` 先运行旧版 `released-host-seams.mjs --consumer`，再运行 `official-composition.mjs`。要验证 0.3，直接运行上文的官方组合。旧版 consumer 探针验证实际关闭，并在按死亡证据清锁后重新打开。隔离同步测试使用复制型安装替身，实际运行 tsdown 并加载复制产物。

AgentLoop可能捕获driver错误，所以whenIdle本身不是成功证据；测试同时检查错误、请求数量、实际工具与completed回合。组件探针通过不能直接把30个consumer验收场景标绿。
