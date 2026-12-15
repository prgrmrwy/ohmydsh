## MODIFIED Requirements

### Requirement: 仓库初始化按最低版本准则校验 Node/npm 工具链

仓库初始化 SHALL 提供无需预装仓库依赖或 Bash 即可执行的 Node 入口，按根 `package.json` 的 engines 分别校验 Node 和 npm 的完整版本范围。任一版本不在支持范围内时 SHALL 在安装依赖前拒绝并给出指引，两者均在范围内时 SHALL 通过版本检查。`.nvmrc` SHALL 继续作为推荐版本单一来源，不匹配仅提示。检查不得依赖尚未安装的 zx/semver，不得为了 `.mjs` 改写人为提高 Node 最低值；真实运行体或依赖更高要求另行按实际约束校验，不伪称较低版本可完成完整 build。

版本比较不再要求 Bash 实现。Windows 的 npm 检查与安装 SHALL 不依赖 Git Bash。锁定安装 SHALL 采用根 lock 的 `npm ci`，与 npm link 命令注册分离；健康依赖重复初始化不重复安装，显式 force 可重装。仓库 SHALL NOT 在 engines 外用 packageManager 等字段声明冲突的精确包管理器版本；不写 nested lock。安装失败 SHALL 非零返回，不继续报告初始化成功或修改全局 bin。

Node 缺失时无法运行 Node 初始化入口，安装文档 SHALL 提供完整版本范围和安装方式；若保留旧 POSIX wrapper，它 SHALL 在 exec 前对缺 Node 提示，不承担另一份初始化逻辑。

#### Scenario: 高于最低版本但不等于推荐版本
- **GIVEN** 实际 Node 和 npm 均满足 engines，Node 与 .nvmrc 不同（例如 26.13.1）
- **WHEN** 执行初始化
- **THEN** 提示推荐值并安装缺失根依赖，退出码为 0

#### Scenario: 版本位于两个支持区间之间
- **GIVEN** Node 范围为 `^24.22.3 || >=26.13.1`，实际为 25.x 或 26.13.0，npm 版本受支持
- **WHEN** 执行初始化
- **THEN** 非零退出，报告实际版本、完整支持范围与安装指引，未运行 npm ci

#### Scenario: 低于最低版本
- **GIVEN** Node 或 npm 低于 engines 最低值
- **WHEN** 执行初始化
- **THEN** 非零退出，报告实际版本、完整支持范围与升级指引，未运行 npm ci

#### Scenario: 工具链缺失
- **GIVEN** PATH 中没有 npm，或没有 node
- **WHEN** 分别执行 Node 初始化入口，或检查安装指引/运行保留的 POSIX wrapper
- **THEN** 缺 npm 的初始化非零且给出安装说明；缺 Node 的文档含支持范围与下载指引，wrapper 存在时也在非零退出前给出同类提示

#### Scenario: 最低版本声明保持单一准则
- **GIVEN** engines、初始化实现和安装文档均可读取
- **WHEN** 执行一致性检查
- **THEN** 完整版本范围描述一致，无冲突的精确 packageManager 字段；推荐版本不被当成必须相等值

#### Scenario: 重复初始化与安装失败
- **GIVEN** 一次初始化完成；另一个隔离 fixture 的 npm ci 被设为失败
- **WHEN** 对前者重复初始化，对后者首次初始化
- **THEN** 前者不再安装，后者非零退出且未注册全局 bin或报告成功
