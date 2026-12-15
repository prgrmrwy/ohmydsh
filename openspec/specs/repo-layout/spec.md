# repo-layout Specification

## Purpose
定义 ohmydsh 仓库的目录结构、总配置 manifest 契约,以及将启用的定制和环境级指令物化到 DSH 部署环境的 sync 行为。

## Requirements

### Requirement: 总配置 manifest 声明 DSH 版本与定制列表
仓库根必须(SHALL)包含 `dsh.yaml` manifest。manifest 必须声明锁定的 DSH 版本与定制列表,其中每项必须包含 `id`、`type`、`enabled`,且 `package` 与 `preset` 类型必须包含 `version`。manifest 可(MAY)声明顶层 `dependencies` 列表:无 bundle 的支撑包(如 remote 定制缺失的 peer),每项为含精确版本的 npm spec;定制条目可(MAY)通过 `deps` 引用其中的包名声明归属,被引用的包名必须存在于顶层 `dependencies`,否则 sync 报错。

#### Scenario: 读取 manifest
- **WHEN** 用户读取 `dsh.yaml`
- **THEN** 每项定制的 id、类型、版本(按需)与启用状态均显式可见

#### Scenario: 声明支撑依赖
- **WHEN** 某定制需要运行体未携带的 npm 支撑包
- **THEN** 该支撑包以含精确版本的 spec 列入顶层 `dependencies`,依赖它的定制条目通过 `deps` 引用其包名;引用不存在的包名时 sync 报错

#### Scenario: manifest 缺失
- **WHEN** sync 运行时 `dsh.yaml` 不存在
- **THEN** sync 以错误退出,并指明缺失的 manifest 及其创建方式

### Requirement: 定制单元遵循社区 bundle 标准
`package` 类定制必须(SHALL)是自包含目录,其 `package.json` 必须声明 `dsh.bundle` manifest,其 composition 行必须位于自带 `cordis.patch.yml` 中,从而可通过 `dsh plugin add` 安装。`preset` 类定制必须(SHALL)是包含 `agent.cordis.yml` 的目录。`patch` 类定制必须是 YAML patch-list 片段。`skill` 类定制必须在自身目录下提供 skill 定义。

#### Scenario: 新增 package 定制
- **WHEN** 在 `packages/<name>/` 下新增一个 package 定制
- **THEN** 该目录包含带 `dsh.bundle` 的 `package.json` 与 `cordis.patch.yml`,且 `dsh plugin add` 安装成功

#### Scenario: 新增 preset 定制
- **WHEN** 在 `presets/<id>/` 下新增一个 preset 定制
- **THEN** 该目录包含 `agent.cordis.yml`,且该 preset 可被 DSH roster 挂载

### Requirement: manifest 支持本地与远端两种定制来源
每项定制必须(SHALL)通过 `source` 字段声明来源:`local`(自研,源码位于该条目**所属根**下的 `packages/<id>/`)或 `remote`(第三方插件)。公开 manifest 条目的所属根是公开仓库根;overlay 条目的所属根是 overlay 根(见「本地 manifest overlay 追加不可公开定制」)。`remote` 定制必须包含 `spec`(npm 或 git 地址,含精确版本 pin),仓库不得 vendor 其源码;对 `remote` 定制的个人配置覆盖必须存放在所属根的 `patches/<id>.yml`。

#### Scenario: 声明 remote 定制
- **WHEN** manifest 中某定制 `source: remote`
- **THEN** 其 `spec` 包含精确版本 pin,且仓库中不存在其源码拷贝

#### Scenario: 声明 local 定制
- **WHEN** 公开 manifest 中某定制 `source: local`
- **THEN** 其源码位于公开仓库的 `packages/<id>/`,按社区 bundle 标准维护

#### Scenario: 公开条目不从 overlay 根取源码
- **GIVEN** overlay 根与公开仓库根不同,且 overlay 根下存在 `packages/<id>/`,而公开 manifest 中存在同 `<id>` 的 local package 条目
- **WHEN** 运行 sync
- **THEN** 该公开条目以公开仓库的 `packages/<id>/` 安装,profile `package.json` 中其依赖 spec 为 `file:<公开仓库根>/packages/<id>`

### Requirement: sync 幂等地物化启用定制
sync 工具必须(SHALL)把每项启用定制物化到 DSH 部署环境(`~/.dsh`),且必须幂等:在仓库未变更时连续运行两次,第二次不得产生任何变化。

#### Scenario: 重复运行 sync 为空操作
- **WHEN** 仓库无变更时连续运行 sync 两次
- **THEN** 第二次运行报告无任何变化

#### Scenario: 禁用定制不出现在部署面
- **WHEN** 某定制 `enabled: false`
- **THEN** sync 不在部署面留下该定制的任何痕迹

#### Scenario: 启用定制被物化
- **WHEN** 某定制 `enabled: true`
- **THEN** 按其类型,其包被安装、其 patch 行被合并、或其 preset/skill 被复制

### Requirement: sync 自行确保目标 profile 骨架存在

sync 必须(SHALL)在物化任何 package 类定制或执行 reset 之前,确保目标 profile 目录下存在可用的 profile manifest。当该 manifest 不存在时,sync 必须(SHALL)自行将其物化,不得(SHALL NOT)要求用户先以其他方式启动过 DSH,也不得把该前置的缺失表述为 package 物化失败。

profile 骨架的内容必须(SHALL)以所 pin 的 DSH 运行体自身的 profile 模板为真相源。仓库不得(SHALL NOT)保存一份独立的 profile 模板副本,以免运行体升级后二者产生偏差。

该步骤必须(SHALL)幂等:manifest 已存在时不得触碰任何既有文件,不得改写既有 bundle 列表、依赖或用户 patch 层,且必须使该次运行在部署面上表现为空操作。

该步骤必须(SHALL)fail closed:骨架无法物化时,sync 必须报告该失败本身并以非零退出码结束,使首因可见;不得(SHALL NOT)在骨架缺失的情况下继续以"逐个 package 安装失败"的形式暴露次生错误。

#### Scenario: 全新环境首次物化
- **WHEN** 用户在不存在 `$DSH_HOME` profile 骨架的机器上首次运行 sync
- **THEN** sync 按运行体模板物化该 profile 骨架,并在同一次运行内完成 manifest 中全部启用定制的物化,不报告 profile manifest 缺失

#### Scenario: 骨架物化先于 package 安装
- **WHEN** sync 在同一次运行中既需要物化 profile 骨架,又需要安装 package 定制
- **THEN** 骨架物化先于任何 package 安装动作发生,使这些安装在已就绪的 profile 上执行

#### Scenario: 骨架已存在时为空操作
- **WHEN** 目标 profile manifest 已存在且部署面与 manifest 一致
- **THEN** sync 不重新初始化该骨架,不修改其内容,并报告无任何变化

#### Scenario: 全新环境执行 reset
- **WHEN** 用户在不存在 profile 骨架的机器上执行 sync 的 reset 动作
- **THEN** sync 先物化骨架再执行 reset,不报告 profile manifest 缺失

#### Scenario: 骨架无法物化
- **WHEN** profile manifest 缺失且 sync 无法物化骨架(如目标版本运行体不可用)
- **THEN** sync 报告骨架初始化失败并以非零退出码结束,错误信息指明目标 profile 与其目录

### Requirement: sync 按 manifest 承诺核验已部署 package 的完整性

判断某个 package 是否需要重新物化时,sync 不得(SHALL NOT)仅依据元数据(已部署 `package.json` 的 version、源码内容哈希、记录的 install spec)或安装命令的退出码。安装命令的退出码只证明安装动作**执行过**,不证明产物**已到位**。sync 必须(SHALL)核验该 package 的 manifest 所承诺的运行时文件确实存在于部署面,并在缺失时重新物化。该核验必须(SHALL)同等适用于 `local` 与 `remote` 来源,以及首次安装与后续运行。

所核验的文件集合必须(SHALL)由 manifest 自身推导(`main`、`exports`、`dsh.bundle.patch`),并必须(SHALL)保守取值:条件映射按运行时实际选用的条件**首个匹配**解析,不得取所有分支的并集;通配符子路径、`null` 目标、目录目标与 fallback 数组不得产生具体文件要求;类型声明(`types`/`typings`)不属于运行时文件。健康的 package 不得(SHALL NOT)被误判为残缺。

修复必须(SHALL)保证失败后的部署面不劣于修复前:sync 不得(SHALL NOT)在重装成功之前删除既有部署副本,使"残缺"退化为"缺失";若修复过程中需要移除既有副本,必须(SHALL)在失败时将其复原,且不得遗留中间目录。

当某 package 的来源本身无法满足其 manifest(如发布物残缺)时,重装无法收敛。sync 必须(SHALL)以非零退出码报告该情况,并且不得(SHALL NOT)在后续每次运行中重复执行注定失败的安装;当该 package 的身份(版本或 spec)发生变化时,必须(SHALL)重新尝试。

#### Scenario: 部署副本缺失入口文件
- **WHEN** 某已部署 package 的 `package.json` 完好,但其 manifest 承诺的运行时文件缺失(如安装被中断)
- **THEN** sync 报告该部署残缺并重新物化,使缺失文件恢复;而不是报告 `up-to-date`

#### Scenario: 自愈后保持幂等
- **WHEN** 残缺部署已被修复且此后无任何变更
- **THEN** 后续 sync 报告无变化,且不再发起安装

#### Scenario: 健康部署不被误判
- **WHEN** 部署面完整,其中包含仅声明类型条件、通配符子路径或 ESM 专用而仍声明 `require` 分支的 package
- **THEN** sync 不将其判定为残缺,该次运行在部署面上为空操作

#### Scenario: 修复失败不劣化部署面
- **WHEN** 针对残缺 package 的重装因外部原因(如网络中断)失败
- **THEN** sync 以非零退出码报告失败,原有部署副本保持原样而非被删除,且不遗留中间目录

#### Scenario: 来源自身残缺
- **WHEN** 某 package 的来源无法满足其 manifest,重装后仍缺少承诺的文件
- **THEN** sync 以非零退出码报告该 package 无法通过重装修复;在其身份未变化前,后续运行不再重复安装

### Requirement: 部署账本跨仓库更名持久存续
sync 必须(SHALL)将部署所有权记录(每项已物化产物的来源与部署内容哈希)持久化到 `$DSH_HOME` 下的单一账本文件。该账本的文件名必须(SHALL)与仓库名称无关,不得(SHALL NOT)包含仓库名或随仓库更名而变化。sync 必须(SHALL)在读取任何状态之前迁移历史命名的账本:当当前账本不存在而存在一个或多个历史命名账本时,必须采用其中最新世代并将其**移动**(而非复制)到当前文件名,从而延续对既有部署产物的所有权;更旧世代的账本必须(SHALL)被报告为已被取代,且不得(SHALL NOT)被删除。账本缺失不得(SHALL NOT)被当作"目标未托管"的证据用于放宽任何 fail-closed 判定。

#### Scenario: 仓库更名后首次 sync
- **WHEN** 仓库更名导致账本仅存在于历史文件名下,而已部署产物保持不变
- **THEN** sync 采用该账本并将其移动到与仓库名无关的当前文件名,保留全部所有权记录;既有产物按托管路径正常更新,不报"未托管"错误

#### Scenario: 多个历史世代并存
- **WHEN** `$DSH_HOME` 下同时存在多个历史命名的账本
- **THEN** sync 采用最新世代完成迁移,并将更旧世代报告为已被取代且保留其文件

#### Scenario: 迁移后保持幂等
- **WHEN** 迁移完成后在部署与 manifest 均未变化的情况下再次运行 sync
- **THEN** sync 为空操作,不再执行迁移,也不产生新的变更

#### Scenario: 账本确实缺失时保持 fail closed
- **WHEN** 不存在任何当前或历史命名的账本,而 fail-closed 目标已存在且内容与期望不同
- **THEN** sync 报错并保留原文件,不得因账本缺失而覆盖

### Requirement: 环境级 agent instructions 单例安全物化
manifest 可(MAY)声明顶层 `agentInstructions` 映射,包含布尔 `enabled` 与仓库内相对文件 `source`;该配置不是 customization type。启用时 sync 必须(SHALL)将源内容加 GENERATED/provenance 头后原子物化为 `$DSH_HOME/AGENTS.md`,并记录 `source` 与部署内容哈希。绝对路径、`..` 逃逸及解析到仓库外的源必须被拒绝。

#### Scenario: 首次部署与重复 sync
- **WHEN** `agentInstructions` 启用且目标不存在
- **THEN** sync 生成 `$DSH_HOME/AGENTS.md` 并记录所有权状态;仓库与目标未变时再次 sync 为空操作

#### Scenario: 未托管目标冲突
- **WHEN** 目标已存在、内容不同且没有本仓库的部署状态
- **THEN** sync 报错并保留原文件,不得覆盖

#### Scenario: 托管目标发生漂移
- **WHEN** 目标内容不再匹配状态中的上次部署哈希
- **THEN** sync 报错并保留目标与所有权状态,不得用新源覆盖

#### Scenario: 安全撤销
- **WHEN** 配置被禁用、字段被删除或执行 reset
- **THEN** 仅当目标仍匹配上次部署哈希时删除目标并清除状态;目标不存在时清除陈旧状态;内容漂移时保留目标与状态并报错

### Requirement: sync 按来源分发物化
sync 必须(SHALL)按 `source` 分发物化动作：`local` 在安装前根据源码和构建输入生成或复用当前 checkout 的运行产物，再用仓库路径安装；`remote` 用其 `spec` 从原址安装。local 构建失败时必须在替换已部署 package 前报错停止，不得安装缺失或陈旧的 checkout 产物；两种来源必须共享相同的开关、幂等与生成标记语义。

#### Scenario: 混合清单一次 sync
- **WHEN** manifest 同时包含已启用的 `local` 与 `remote` 条目，且 local package 构建依赖已由根安装准备
- **THEN** 一次 sync 运行生成必要的 local 运行产物，并使两类定制全部就位

#### Scenario: 未变源码重复 sync
- **WHEN** local package 的源码、构建配置和依赖均未变化，且运行产物存在并与构建输入匹配
- **THEN** 后续 sync 复用该运行产物，部署面不发生变化

#### Scenario: local 构建失败
- **WHEN** 已启用 local package 的运行产物缺失或过期，且其构建命令失败
- **THEN** sync 以明确错误退出，并保留此前已部署的可用 package，不执行该 package 的 remove/reinstall

#### Scenario: remote 版本 pin 复现
- **WHEN** 同一 manifest 在全新环境运行 sync
- **THEN** 安装的 `remote` 定制版本与 manifest 中的 pin 一致

### Requirement: 开关可逆且不删除仓库内容
修改定制的 `enabled` 值并重跑 sync,必须(SHALL)将其从部署面添加或移除,同时其文件保留在仓库中。

#### Scenario: 禁用后再启用
- **WHEN** 某定制被禁用随后又被启用,且每次变更后都运行 sync
- **THEN** 部署面先失去后重新获得该定制,仓库副本全程不变

### Requirement: 定制项可声明环境变量覆盖有效启用状态

manifest 中每项定制可(MAY)声明可选字符串字段 `enabledEnv`,取值必须(SHALL)匹配大写 `DSH_` 前缀环境变量命名约定(`^DSH_[A-Z0-9_]+$`),否则 sync 必须(SHALL)在加载阶段报错并以非零退出码结束,不产生任何物化动作。

声明了 `enabledEnv` 的定制,其**有效启用状态**必须(SHALL)按以下规则计算:同名环境变量存在且非空白时,按真值(`1`/`true`/`yes`/`on`,大小写不敏感)与假值(`0`/`false`/`no`/`off`,大小写不敏感)判定,命中即以该判定结果作为有效启用状态;环境变量未设置、为空白,或取值无法归入真假两类中任一类时,必须(SHALL)完全回退到该定制自身的 `enabled` 字段(未声明 `enabled` 时按 `true`)。未声明 `enabledEnv` 的定制不受本要求影响,行为与既有 `enabled` 语义完全一致。

该覆盖只影响 sync 计算出的有效启用状态,不得(SHALL NOT)改写仓库中 manifest `enabled` 字段的记录值,也不改变"禁用不删除仓库内容"的既有可逆语义。下游物化(package 安装/移除、preset/skill 复制/清理、patch 片段合并)必须(SHALL)统一使用折算后的有效状态,其结果与手写对应 `enabled` 值产生的物化结果不可区分。

#### Scenario: 环境变量命中真值覆盖仓库默认关闭
- **WHEN** 某定制在 manifest 中 `enabled: false` 且声明 `enabledEnv: DSH_XXX`,运行 sync 时环境变量 `DSH_XXX=1`
- **THEN** 该定制被当作启用物化,与手写 `enabled: true` 的物化结果一致

#### Scenario: 环境变量命中假值覆盖仓库默认开启
- **WHEN** 某定制 `enabled: true` 且声明 `enabledEnv: DSH_XXX`,运行 sync 时环境变量 `DSH_XXX=0`
- **THEN** 该定制被当作禁用从部署面移除,仓库中该定制的源码目录与 manifest 条目保持不变

#### Scenario: 环境变量未设置时回退到 manifest
- **WHEN** 某定制声明了 `enabledEnv`,但对应环境变量未设置、为空白,或取值无法识别为真值或假值
- **THEN** sync 按该定制自身的 `enabled` 字段决定有效启用状态,不因声明了 `enabledEnv` 而改变结果

#### Scenario: 非法环境变量名拒绝运行
- **WHEN** 某定制的 `enabledEnv` 取值不匹配大写 `DSH_` 前缀命名约定
- **THEN** sync 在加载 manifest 阶段即报错并以非零退出码结束,不物化任何定制的变更

#### Scenario: 未声明 enabledEnv 行为不变
- **WHEN** 某定制未声明 `enabledEnv`
- **THEN** 其有效启用状态完全由 manifest 的 `enabled` 字段决定,sync 不读取任何环境变量参与该定制的启用判定

### Requirement: 本地 manifest overlay 追加不可公开定制

仓库可(MAY)存在一个**本地 manifest overlay**:默认路径为仓库根 `dsh.yaml.local`,或由环境变量 `DSH_LOCAL_MANIFEST` 指定的绝对路径(该变量非空白时**取代**默认路径,而非叠加;非空白但不是绝对路径时,不得按当前工作目录解析:sync、插件升级检查与插件自动升级必须(SHALL)报错并以非零退出码结束;启动清单必须(SHALL)不列出任何 overlay 条目并在标准错误输出指明该变量必须是绝对路径,但不得因此失败,因为清单不得阻塞启动)。该文件必须(SHALL)被版本控制忽略,用于承载不可公开的定制(内网包、内网采集器、含本机绝对路径的片段)。

overlay 文件解析符号链接后所在的目录称为 **overlay 根**。overlay 根可以(MAY)是一个与本仓库目录同构的私有仓库,在自己的 `packages/`、`skills/`、`presets/`、`patches/` 下承载 overlay 条目的源码。overlay 条目的一切本地路径必须(SHALL)相对 overlay 根解析:`source: local` package 的 `packages/<id>/`、skill 的 `skills/<id>/`、preset 的 `presets/<id>/`、patch 的 `patches/<id>.yml`,以及 `buildInputs`。overlay 条目不得(SHALL NOT)从公开仓库根读取源码;公开条目也不得(SHALL NOT)从 overlay 根读取源码。overlay 位于公开仓库根时,两者是同一目录,行为与引入 overlay 根之前一致。

overlay 根与公开仓库根具有**同等信任**:两者都由本机使用者维护。下述越界与预检约束用于在执行前拦截配置错误(路径写错、私有仓库未克隆或切错分支),不以防御恶意 overlay 为目标;源码目录内部嵌套的符号链接不在检查范围内。

每条定制解析出的源码路径(上述目录或文件、每个 `buildInputs` 文件或目录,以及 local package 每个 `compatDependencies[].path` 目录)在解析符号链接后必须(SHALL)仍位于其所属根解析符号链接后的目录之内;越界时 sync 必须(SHALL)报错并以非零退出码结束。

sync 必须(SHALL)在对 `$DSH_HOME` 做任何写入(含创建 profile 目录与 profile 骨架、迁移状态账本)之前,对所有启用的定制完成源码预检:local package 的 `package.json`、其每个 `compatDependencies[].path` 下的 `package.json`、preset 的 `agent.cordis.yml`、skill 的 `SKILL.md`、patch 的 `<id>.yml`、每个 `buildInputs` 条目必须存在、类型为普通文件或目录(见「local package 的构建输入可声明文件或目录」)且满足上述越界约束。预检失败时 sync 必须(SHALL)报错并以非零退出码结束,错误信息包含缺失或越界的绝对路径,且 `$DSH_HOME` 下的文件树不发生任何变化(不存在的 profile 目录仍不存在)。

加载 manifest(含 overlay 合并、逐字段校验、保留字段与 npm spec 包名一致性检查)必须(SHALL)不读取任何定制源码。需要读取源码的步骤(local package 包名解析、npm 包名唯一性检查)必须(SHALL)在源码预检通过之后、`$DSH_HOME` 写入之前执行。禁用的 local package 若其 `package.json` 不存在,sync 不得(SHALL NOT)因此报错,该条目视为不在 manifest 中:若此前已部署,按「从 manifest 删除」的既有逻辑移除;若其 `package.json` 存在,sync 必须(SHALL)先确认该文件解析符号链接后位于所属根之内再读取,越界时在任何 `$DSH_HOME` 写入之前报错并以非零退出码结束。已退役的 `hostRuntimeCompatibility` 字段在加载阶段被拒绝(报告该机制已退役),该拒绝不读取源码。`--reset` 只依据部署状态与 profile 现状移除受管部署,必须(SHALL)不执行源码预检、不解析 local 包名,定制源码缺失不得(SHALL NOT)阻止 reset。

overlay 的内容结构必须(SHALL)与 `dsh.yaml` 的 `customizations` **同构**:顶层为映射,其 `customizations` 为定制条目列表,每个条目的字段语义、校验规则与公开 manifest 完全一致(含 `note`、`brief`、`enabledEnv`、`npmScopes` 等)。overlay 条目的审查记录随条目留在该文件内,公开 manifest 不得(SHALL NOT)为其保留任何占位、计数或存在性声明。

overlay 的权限边界必须(SHALL)是**只追加定制条目**:

- overlay 不得(SHALL NOT)声明 `dshVersion`、`autoUpdate`、`web`、`agentInstructions`、`dependencies` 或除 `customizations` 之外的任何顶层字段;出现此类字段时 sync 必须(SHALL)在加载阶段报错并以非零退出码结束,不产生任何物化动作。
- overlay 条目的 `id` 与公开 manifest 中任一条目的 `id` 相同时,sync 必须(SHALL)报错并以非零退出码结束;overlay 不得(SHALL NOT)覆盖、改写或禁用公开 manifest 中的条目。
- overlay 条目之间的 `id` 重复同样必须(SHALL)报错。
- 条目的所属根只能由 sync 根据条目来自哪个文件推导;任一 manifest(公开或 overlay)的条目自行声明 sync 用于记录来源或所属根的内部字段(`overlaySource`、`sourceRoot`)时,sync 必须(SHALL)在加载阶段报错并以非零退出码结束。
- remote package 的 `spec` 是 npm registry spec(`<name>@<version>`)且同时声明 `name` 时,`name` 必须(SHALL)等于从 `spec` 解析出的包名,否则 sync 在加载阶段报错并以非零退出码结束;包名唯一性检查使用安装时实际生效的包名。
- 合并后任意两个 package 条目(含可解析包名的禁用条目)解析出相同的 npm 包名,或某个 package 条目的 npm 包名、顶层 `dependencies` 中的包名与任一 local package 的 `compatDependencies[].name` 三者之间出现重复时,sync 必须(SHALL)在任何 `$DSH_HOME` 写入之前报错并以非零退出码结束,指明冲突的包名与涉及的条目 id、`dependencies` 或 `compatDependencies`;overlay 不得(SHALL NOT)以不同 id、相同包名的方式替换公开 package 或受管支撑依赖。

overlay 条目必须(SHALL)走与公开条目**完全相同**的校验与安全路径,不得(SHALL NOT)因来源是本地文件而放宽:逐字段类型与命名校验、`source: remote` 的精确版本 pin 要求、`deps` 引用完整性,以及对已退役 `hostRuntimeCompatibility` 字段的拒绝。这些校验必须(SHALL)在任何 profile 或部署面操作之前完成。

overlay 根下 local package 的构建必须(SHALL)以 overlay 根为工作目录,按 overlay 根自己的 npm workspaces 执行;构建失败时的行为与公开 local package 相同(在替换已部署 package 前报错停止)。公开仓库的根 `package.json`、`package-lock.json` 与 `.npmrc` 不得(SHALL NOT)因 overlay 根的存在或其构建而改变。

合并结果必须(SHALL)是所有消费方的唯一事实来源:物化(sync)、启动清单与插件升级检查必须(SHALL)看到同一份合并后的定制列表,并按同一所属根解析 local 条目,不得(SHALL)出现「已物化但清单不可见」或「已物化但升级检查不覆盖」的分裂状态。

插件升级检查对 scoped 包:若该 scope 在 profile 目录的 npm 配置中配置了 registry,元数据查询必须(SHALL)经由以 profile 目录为工作目录的 npm 客户端完成,从而使用与安装相同的 registry 与认证配置;否则沿用默认 registry 查询。升级检查输出的每一行(含 skipped 行)必须(SHALL)携带该条目是否来自 overlay 的来源标记。插件自动升级(改写 manifest 并提交)只改写公开 `dsh.yaml`,因此必须(SHALL)依据该来源标记把 overlay 条目排除在自动改写之外,在输出中标明该条目需在 overlay 中手动升级,且不得(SHALL NOT)因 overlay 条目 upgrade-ready 而改写公开 `dsh.yaml` 或报错退出。

overlay 缺失是**常态而非错误**:文件不存在时 sync 必须(SHALL)静默按公开 manifest 运行,行为与未引入本能力时完全一致。文件存在但无法读取或解析时,必须(SHALL)报错并以非零退出码结束,不得静默跳过。

#### Scenario: overlay 缺失时行为不变
- **WHEN** 仓库不存在 `dsh.yaml.local` 且未设置 `DSH_LOCAL_MANIFEST`
- **THEN** sync 仅按 `dsh.yaml` 物化,不报错、不产生额外输出,结果与未引入 overlay 能力时一致

#### Scenario: overlay 条目被追加物化
- **WHEN** overlay 声明一条启用的定制,其 id 不与公开 manifest 冲突
- **THEN** 该定制按其类型被物化(package 安装 / patch 行合并 / preset·skill 复制),与写在公开 manifest 中的同一条目物化结果不可区分

#### Scenario: overlay 条目出现在启动清单与升级检查
- **WHEN** overlay 声明了一条启用的 remote package 定制
- **THEN** 启动清单列出该定制,且插件升级检查覆盖该定制的版本 pin

#### Scenario: id 与公开 manifest 冲突时拒绝运行
- **WHEN** overlay 条目的 `id` 与 `dsh.yaml` 中某条目的 `id` 相同
- **THEN** sync 在加载阶段报错并以非零退出码结束,指明冲突的 id,不物化任何变更

#### Scenario: overlay 声明顶层字段时拒绝运行
- **WHEN** overlay 声明了 `dshVersion`、`autoUpdate`、`web`、`agentInstructions`、`dependencies` 或其他非 `customizations` 的顶层字段
- **THEN** sync 在加载阶段报错并以非零退出码结束,指明越权字段,不物化任何变更

#### Scenario: overlay 条目不因来源而放宽校验
- **WHEN** overlay 条目缺少必填字段、`source: remote` 缺少精确版本 pin,或声明了已退役的 `hostRuntimeCompatibility`
- **THEN** sync 以与公开 manifest 中同类错误相同的方式报错并以非零退出码结束,且在任何 profile 操作之前发生

#### Scenario: overlay 存在但不可解析时拒绝运行
- **WHEN** overlay 文件存在但无法读取,或不是合法 YAML 映射
- **THEN** sync 报错并以非零退出码结束,不静默跳过该层

#### Scenario: 环境变量指定 overlay 路径
- **WHEN** 设置 `DSH_LOCAL_MANIFEST` 为一个存在的 overlay 绝对路径
- **THEN** sync 读取该路径作为 overlay,且不再读取仓库根的 `dsh.yaml.local`

#### Scenario: 公开 manifest 不承载不可公开定制的痕迹
- **WHEN** 某定制因不可公开而由 overlay 承载
- **THEN** 公开 `dsh.yaml` 中不存在该定制的条目、包名、内部地址或存在性声明

#### Scenario: 含 overlay 时 sync 仍幂等
- **WHEN** 存在 overlay 且仓库与 overlay 均无变更,连续运行 sync 两次
- **THEN** 第二次运行报告无任何变化

#### Scenario: 外部 overlay 根的 patch 与 skill 从该根物化
- **GIVEN** `DSH_LOCAL_MANIFEST` 指向公开仓库之外的目录 `<R>/dsh.yaml.local`,其中声明启用的 patch `p` 与 skill `s`;`<R>/patches/p.yml` 与 `<R>/skills/s/` 存在,公开仓库中不存在 `patches/p.yml` 与 `skills/s/`
- **WHEN** 运行 sync
- **THEN** sync 以退出码 0 结束,生成的 `cordis.patch.yml` 含 `fragment: p` 及 `<R>/patches/p.yml` 的内容,且 `$DSH_HOME/skills/s/` 的内容与 `<R>/skills/s/` 一致

#### Scenario: 外部 overlay 根缺少条目源码时在物化前拒绝运行
- **GIVEN** 外部 overlay 根 `<R>` 中声明启用的 patch `p`,上一次 sync 已生成含 `fragment: p` 的 `cordis.patch.yml`;随后 `<R>/patches/p.yml` 被删除,而公开仓库中存在 `patches/p.yml`
- **WHEN** 运行 sync
- **THEN** sync 以非零退出码结束,错误信息包含 `<R>/patches/p.yml`,且 `cordis.patch.yml` 与运行前逐字节相同(仍含 `fragment: p`)

#### Scenario: 公开条目缺少源码时同样在物化前拒绝运行
- **GIVEN** 公开 manifest 中启用的 skill `s` 缺少 `skills/s/SKILL.md`,另一启用 patch 的片段内容相对上次 sync 已变化
- **WHEN** 运行 sync
- **THEN** sync 以非零退出码结束,错误信息包含缺失的 `SKILL.md` 路径,且 `cordis.patch.yml` 与运行前逐字节相同

#### Scenario: 源码经符号链接越出所属根时拒绝运行
- **GIVEN** 外部 overlay 根 `<R>` 的 `patches/p.yml` 是指向 `<R>` 之外文件的符号链接,overlay 声明启用的 patch `p`
- **WHEN** 运行 sync
- **THEN** sync 以非零退出码结束,错误信息指明 `p` 的源码越出 `<R>`,`cordis.patch.yml` 与运行前逐字节相同

#### Scenario: compat 依赖目录缺失或越界时在物化前拒绝运行
- **GIVEN** overlay 中启用的 local package `q` 声明 `compatDependencies: [{ name: C, path: vendor/c }]`,`<R>/packages/q/vendor/c/package.json` 不存在(或 `vendor/c` 是指向 `<R>` 之外的符号链接),且公开 manifest 顶层 `dependencies` 新增了一个尚未安装的包
- **WHEN** 运行 sync
- **THEN** sync 以非零退出码结束,错误信息包含 `vendor/c` 的绝对路径,profile `package.json` 与运行前逐字节相同

#### Scenario: 全新环境预检失败时不创建 profile
- **GIVEN** `$DSH_HOME` 为空目录,overlay 中启用的 patch `p` 缺少 `<R>/patches/p.yml`
- **WHEN** 运行 sync
- **THEN** sync 以非零退出码结束,`$DSH_HOME` 仍为空目录

#### Scenario: DSH_LOCAL_MANIFEST 为相对路径时拒绝运行
- **GIVEN** `DSH_LOCAL_MANIFEST=private/dsh.yaml.local`
- **WHEN** 运行 sync
- **THEN** sync 在加载阶段报错并以非零退出码结束,错误信息指明该变量必须是绝对路径,profile `package.json` 不变

#### Scenario: DSH_LOCAL_MANIFEST 为相对路径时启动清单降级
- **GIVEN** `DSH_LOCAL_MANIFEST=private/dsh.yaml.local`,profile 中已安装公开 manifest 的 package
- **WHEN** 运行启动清单
- **THEN** 清单以退出码 0 结束并列出公开 package,不列出任何 overlay 条目,标准错误输出包含 `DSH_LOCAL_MANIFEST` 与「绝对路径」

#### Scenario: 外部 overlay 根的 local package 在该根内构建并安装
- **GIVEN** 外部 overlay 根 `<R>` 是含 `workspaces: ["packages/*"]` 的 npm 项目,overlay 声明启用的 local package `q`,`<R>/packages/q/package.json` 声明 `build` 脚本
- **WHEN** 运行 sync
- **THEN** 构建命令以 `<R>` 为工作目录执行,profile `package.json` 中该包的依赖 spec 为 `file:<R>/packages/q`,且公开仓库的 `package.json` 与 `package-lock.json` 内容与运行前逐字节相同

#### Scenario: 外部 overlay 根的 local package 构建失败
- **GIVEN** 外部 overlay 根 `<R>` 中启用的 local package `q` 运行产物缺失,其 `build` 脚本以非零状态退出
- **WHEN** 运行 sync
- **THEN** sync 以非零退出码结束,错误信息指明 `q` 构建失败,且不对 `q` 执行安装或移除

#### Scenario: buildInputs 越出 overlay 根时拒绝运行
- **GIVEN** overlay 条目的 `buildInputs` 含 `../outside.txt`
- **WHEN** 运行 sync
- **THEN** sync 在加载阶段报错并以非零退出码结束,不产生任何 profile 变更

#### Scenario: overlay 经符号链接置于仓库根
- **GIVEN** 公开仓库根的 `dsh.yaml.local` 是指向 `<R>/dsh.yaml.local` 的符号链接,未设置 `DSH_LOCAL_MANIFEST`,overlay 声明的 patch `p` 仅存在于 `<R>/patches/p.yml`
- **WHEN** 运行 sync
- **THEN** sync 以退出码 0 结束,生成的 `cordis.patch.yml` 含 `fragment: p`

#### Scenario: overlay 以相同 npm 包名顶替公开 package 时拒绝运行
- **GIVEN** 公开 manifest 含 package 条目 `a`(npm 包名 `N`),overlay 含 id 为 `b`、显式 `name: N` 的 remote package 条目
- **WHEN** 运行 sync
- **THEN** sync 在加载阶段报错并以非零退出码结束,错误信息包含 `N`、`a` 与 `b`,profile `package.json` 不变

#### Scenario: overlay package 与顶层 dependencies 同名时拒绝运行
- **GIVEN** 公开 manifest 顶层 `dependencies` 含 `D@1.0.0`,overlay 含显式 `name: D` 的 remote package 条目 `b`
- **WHEN** 运行 sync
- **THEN** sync 在加载阶段报错并以非零退出码结束,错误信息包含 `D` 与 `b`,profile `package.json` 不变

#### Scenario: overlay package 与 compat 依赖同名时拒绝运行
- **GIVEN** 公开 manifest 中 local package `a` 声明 `compatDependencies: [{ name: C, ... }]`,overlay 含显式 `name: C` 的 remote package 条目 `b`
- **WHEN** 运行 sync
- **THEN** sync 在加载阶段报错并以非零退出码结束,错误信息包含 `C`、`a` 与 `b`,profile `package.json` 不变

#### Scenario: 自动升级不改写 overlay 条目
- **GIVEN** overlay 含 remote package 条目 `b`,升级检查判定其为 upgrade-ready,公开 manifest 无 upgrade-ready 条目
- **WHEN** 以 `--yes` 运行插件自动升级
- **THEN** 命令以退出码 0 结束,输出标明 `b` 需在 overlay 中手动升级,公开 `dsh.yaml` 与运行前逐字节相同,且不产生 git 提交

#### Scenario: 升级检查的每一行携带来源标记
- **GIVEN** 公开 manifest 含 remote package `a`,overlay 含 remote package `b` 与非 npm spec 的 remote package `g`
- **WHEN** 调用升级检查
- **THEN** `a` 的行标记为非 overlay,`b` 与 `g`(skipped)的行都标记为来自 overlay

#### Scenario: 升级检查按 scope 解析 registry
- **GIVEN** overlay 含 remote package 条目,包名为 `@example/q`,profile 目录 npm 配置中 `@example:registry` 指向一个测试 registry
- **WHEN** 运行升级检查
- **THEN** 对 `@example/q` 的元数据查询经由 npm 客户端发往该测试 registry,且请求携带 profile npm 配置中为该 registry 设置的认证令牌

#### Scenario: npm spec 与 name 不一致时拒绝运行
- **GIVEN** overlay 含 remote package 条目 `b`,`spec: dsh-example@1.0.0`,`name: other-name`
- **WHEN** 运行 sync
- **THEN** sync 在加载阶段报错并以非零退出码结束,错误信息包含 `dsh-example`、`other-name` 与 `b`,profile `package.json` 不变

#### Scenario: 禁用的 overlay local package 缺少源码不阻止 sync
- **GIVEN** overlay 中 local package `q` 为 `enabled: false`,`<R>/packages/q/` 不存在;上一次 sync 曾在 `q` 启用时部署了它
- **WHEN** 运行 sync
- **THEN** sync 以退出码 0 结束,profile `package.json` 的 `dependencies` 中不再含 `q` 的包名

#### Scenario: overlay 源码缺失不阻止 reset
- **GIVEN** overlay 中启用的 local package `q` 与 patch `p` 此前已部署,随后 `<R>/packages/q/` 与 `<R>/patches/p.yml` 被删除
- **WHEN** 运行 `sync --reset`
- **THEN** 命令以退出码 0 结束,profile `package.json` 的 `dependencies` 中不再含 `q` 的包名,`cordis.patch.yml` 不含 `fragment: p`

#### Scenario: 禁用 local package 的 package.json 越出所属根时拒绝运行
- **GIVEN** overlay 中 local package `q` 为 `enabled: false`,`<R>/packages/q/package.json` 是指向 `<R>` 之外文件的符号链接
- **WHEN** 运行 sync
- **THEN** sync 以非零退出码结束,错误信息指明 `q` 的 `package.json` 越出 `<R>`,`$DSH_HOME` 不变

#### Scenario: 条目自行声明所属根时拒绝运行
- **GIVEN** 公开 manifest 或 overlay 的某条目声明 `sourceRoot: /tmp/elsewhere` 或 `overlaySource: x`
- **WHEN** 运行 sync
- **THEN** sync 在加载阶段报错并以非零退出码结束,错误信息指明该字段为保留字段,profile `package.json` 不变

#### Scenario: 启动清单列出外部 overlay 根的 local package
- **GIVEN** 外部 overlay 根 `<R>` 中启用的 local package `q` 的 `package.json` 名为 `@example/q`,且 profile 中已安装该包
- **WHEN** 运行启动清单
- **THEN** 清单中 `@example/q` 一行带有来自 manifest 的说明,而非仅有包自身 `description`

#### Scenario: 运行体兼容源码缺失不阻止 reset
- **GIVEN** profile 曾部署受管 package,仓库已删除 `packages/dsh-pet/compat/`,公开 manifest 不再声明 `hostRuntimeCompatibility`
- **WHEN** 运行 `sync --reset` 或常规 sync
- **THEN** 两者均不因缺少兼容运行体源码而失败;若 manifest 或 overlay 重新声明该字段,常规 sync 在加载阶段报告该机制已退役并以非零退出码结束,`$DSH_HOME` 不变

### Requirement: 生成文件带标记且按序合并
sync 生成的文件（含 patch 层）必须（SHALL）带有生成标记头，声明仓库为真相源。多个启用定制贡献的 patch 行必须按 manifest 顺序合并。

sync SHALL 在 profile patch（`profiles/<profile>/cordis.patch.yml`）中只替换自身生成标记圈定的区段，MUST NOT 整文件独占运行时配置。区段末尾 SHALL 带空 insert 锚行，使运行时追加的新行落在区段外。除下述显式所有键维护与空序列规范化外，区段外内容 SHALL 原样保留；MUST NOT 删除或覆盖用户设置。不得仅因运行体提供更高优先级的 home 层就把可编辑配置迁到该层，从而使 config-editor 拒绝用户保存。

在 0.2+ 运行体上，`mergeConfig: true` 片段的 config SHALL 维护在区段外最后一条同 id 的运行时所有行中；缺席时播种，存在时只更新片段声明的键，其余运行时键、注释与 `!!js` 表达式 SHALL 保留。配置表单编辑与再次 sync 后两类键同时生效仍是实际候选验收 gate，不能以文档对齐或单测代替。

运行时 ConfigEditor 与 sync 的 patch 读改写 SHALL 使用同一 profile `package.json` 文件锁，锁须覆盖读取、组合、验证、备份与原子发布，不能只锁最终写入。patch、备份与所有权账本 SHALL 为 owner-only。sync SHALL 记录逐 row/key 的所有权与原值；片段禁用、删除或移除键时，仅当当前值仍等于自身最后写入值时恢复原值/删除自身引入键。用户后改的值 SHALL 保留并报告未解决退休；多片段同键以最后启用声明为准。未知旧所有权不得推断删除。patch/账本发布中断 SHALL 可通过持久化事务恢复；当前 patch 与事务前后快照均不匹配时 SHALL fail closed，不覆盖运行时后改。

官方新 profile 的空序列（含注释的 `[]`）不是用户配置条目。sync MAY 仅移除该空序列的括号、保留注释，使其可与生成的 block sequence 合成同一文档。sync MUST 在覆盖 patch 与备份前以运行体 YAML 方言验证完整组合为单一序列；无法安全组合时 SHALL 拒绝写入，不得报告 no changes 或丢弃非空用户条目。

覆盖类片段（以既有行 `id` 重新接线、不新增 loader 行）只允许（SHALL）声明它要改变的 config 键；sync 必须（SHALL）把这些键合并进该行在下层已有的 config。覆盖片段不得（SHALL NOT）因合并语义缺失，丢弃运行体或用户在下层写入的其他 config 键。

#### Scenario: 两个启用 patch 定制
- **WHEN** 两个 patch 定制被启用
- **THEN** 生成的 patch 层在生成标记头下按 manifest 顺序包含两个片段

#### Scenario: remote 覆盖片段生效
- **WHEN** 某 `remote` 定制存在对应的 `patches/<id>.yml` 覆盖片段，且两者都启用
- **THEN** 覆盖片段按 manifest 顺序合入生成的 patch 层，并作用于该 `remote` 定制的配置行

#### Scenario: 运行体写入的设置在重复 sync 后保留
- **WHEN** 运行体已把用户在设置页的修改写入 profile patch，随后连续运行 sync 两次
- **THEN** 两次 sync 后该修改仍在 profile patch 中且仍然生效，第二次 sync 报告无变化

#### Scenario: 覆盖片段只合并自身声明的键
- **WHEN** 某覆盖片段为 `id: X` 声明了 config 键 `a`，而下层已有该行 config 键 `b`（例如由运行体从旧 settings 导入）
- **THEN** 生效配置同时包含 `a` 与 `b`；sync MUST NOT 因覆盖片段而丢失 `b`

#### Scenario: 旧运行体上不破坏 profile patch 的其他内容
- **WHEN** 所 pin 的运行体不提供 profile 之上的独立 patch 层，而 profile patch 中存在生成标记区段以外的内容
- **THEN** sync 只替换生成标记区段，区段外内容逐字节保留

#### Scenario: 官方空 profile 首次物化
- **WHEN** 官方 scaffold 创建了带注释的空序列 patch，随后连续运行 sync 两次
- **THEN** 完整 patch SHALL 可被官方 CLI 解析，注释保留，第二次不产生变化

#### Scenario: 组合失败保留原配置与备份
- **WHEN** 生成片段与区段外内容无法合成合法的单一 YAML 序列
- **THEN** sync SHALL 失败并保留既有 patch 与 `.bak`，MUST NOT 覆盖它们或丢弃非空运行时配置

### Requirement: preset 定制按运行体支持的承载方式物化

`preset` 类定制必须（SHALL）按所 pin 运行体实际加载 preset 的方式物化。运行体从目录加载 preset 时，复制到该目录；运行体只接受在 profile 配置中声明 preset 时，必须（SHALL）把 preset 渲染成生成 patch 层中的声明行。系统不得（SHALL NOT）在运行体不再读取的目录里物化 preset，并把此当作「preset 已部署」。

运行体切换后，sync 必须（SHALL）清理旧承载方式下由自身物化的产物，且只清理自身账本记录过的产物。

#### Scenario: 运行体只接受声明式 preset
- **WHEN** 所 pin 运行体不再从 preset 目录加载，而某 preset 定制启用
- **THEN** sync 在生成 patch 层中写入该 preset 的声明行，运行体 roster 可挂载该 preset；sync MUST NOT 只复制到旧目录就报告成功

#### Scenario: 切换承载方式后清理旧产物
- **WHEN** 运行体升级导致 preset 承载方式从目录改为声明
- **THEN** sync 删除自身账本记录的旧目录产物，不触碰其他来源的同名文件

### Requirement: sync 不把运行时安装的插件纳入自身管理

当运行体自带插件管理能力，可在 sync 之外向 profile 安装插件（如 Web 插件页、Agent 插件管理工具）时，sync 必须（SHALL）区分三类插件：运行体出厂 bundle、manifest 声明的定制、运行时自行安装的插件。

sync 不得（SHALL NOT）把运行时自行安装的插件记录为出厂 bundle。sync 必须（SHALL）在输出中报告这类漂移，并且不得静默删除它们。

sync 写入 profile 的 `package.json` 时，必须（SHALL）与运行体的插件管理使用同一把文件锁或等价的互斥机制，避免并发写入互相覆盖。

#### Scenario: 运行时安装的插件被识别为漂移
- **WHEN** 用户经 Web 插件页安装了一个 manifest 未声明的插件，随后运行 sync
- **THEN** sync 报告该插件不在 manifest 中，保留它，且 MUST NOT 把它写入出厂 bundle 记录

#### Scenario: 与运行时插件管理并发写入
- **WHEN** sync 写入 profile 的 `package.json` 时，运行体的插件管理也在写入同一文件
- **THEN** 两者经同一互斥机制串行化，最终文件包含双方的结果，不出现半写或互相覆盖

### Requirement: 定制携带独立版本
每个 `package` 定制必须(SHALL)在 `package.json` 中有 `version`,每个 `preset` 定制必须有 `VERSION` 文件,使 manifest 能独立引用各定制。

#### Scenario: 单个定制版本升级
- **WHEN** 某定制版本升级且 manifest 同步更新
- **THEN** 其他定制的版本不受影响

### Requirement: TypeScript local package 以源码为版本控制真相源
使用 TypeScript 构建的 `local` package 必须(SHALL)提交源码、构建配置和 package manifest，但不得提交标准构建可重建的 `lib/` JavaScript、declaration 或 source map。其 package exports 与 CLI 可继续指向本地生成的 `lib/`。

#### Scenario: 提交 TypeScript local package
- **WHEN** 开发者完成一个 TypeScript local package 的源码变更
- **THEN** Git 变更包含 `src/` 与必要配置，不包含构建生成的 `lib/` 文件

#### Scenario: 全新 checkout 物化 local package
- **WHEN** 用户按仓库初始化流程安装根依赖后，在没有任何预提交 `lib/` 的全新 checkout 运行 sync
- **THEN** sync 生成该 package 所需的运行产物并成功安装可加载的 package

### Requirement: 仓库依赖锁采用根级单一来源
仓库必须(SHALL)仅提交根 `package-lock.json`，并由该 lockfile 覆盖根工具与仓库内 local package 的开发、构建和测试依赖。`packages/*/package-lock.json` 不得进入版本控制。根 lockfile 必须继续作为 `npm ci` 与 Worktree Session lean dependency cache 的依赖指纹来源。

#### Scenario: 从根安装可复现依赖
- **WHEN** 用户在全新 checkout 根据根 `package-lock.json` 执行仓库初始化或 `npm ci`
- **THEN** 根工具和所有纳入管理的 local package 获得完成构建与测试所需的锁定依赖

#### Scenario: local package 依赖发生变化
- **WHEN** 开发者修改 local package 的 dependency 或 devDependency
- **THEN** 仅根 `package-lock.json` 随之更新，package 目录中不产生需提交的独立 lockfile

### Requirement: 自研 package 的运行体 peer 声明跟随 manifest 版本族
仓库内 local package 的运行体兼容声明必须(SHALL)是一个显式区间,而不是跟随 `dshVersion` 的 caret 范围。凡声明了任一 `@deepseek-ai/dsh-*` peer 的 local package,必须(SHALL)同时声明 `engines.dsh`,形如 `>=<下界> <<major>.<minor+1>.0-0`;它的每个 `@deepseek-ai/dsh-*` peer 必须(SHALL)恰好是 `<engines.dsh> || ^<dshVersion>`,且必须(SHALL)有同名 devDependency。

peer 的 `|| ^<dshVersion>` 尾段是当前 pin 的子集,在 DSH 含预发布的匹配语义下不改变判定结果;它存在只是因为 npm 按标准 semver 校验 workspace peer,否则 npm 会拒绝把预发布运行体 hoist 到仓库根,在各 package 下嵌套重复副本,而嵌套副本会越过 worktree 解析到外层 checkout 的旧版本。缺少同名 devDependency 的 peer 会被 npm 按标准语义自动安装,可能装成旧运行体。区间本身需满足:

- 下界必须(SHALL)是该 package 已有实测证据可运行的最低 DSH 版本,且不高于 `dsh.yaml` 的 `dshVersion`;
- 上界必须(SHALL)是下一个 minor 的 `-0` 形式(例如 `<0.3.0-0`)。DSH 按含预发布的语义匹配范围,`<0.3.0` 会接纳 `0.3.0-rc.*`,因此不得(SHALL NOT)使用;也不得(SHALL NOT)省略上界;
- 当前 `dshVersion` 必须(SHALL)在含预发布语义下满足该范围。

两字段必须语义一致,是因为 DSH 0.2.1 起声明了 `engines.dsh` 时只看它,0.2.0 只看 peer;两者不一致会让同一个包在不同运行体上得到不同的兼容结论。

local package 的 `@deepseek-ai/dsh-*` devDependencies 必须(SHALL)等于 `^<dshVersion>`,保证按当前 pin 构建与类型检查。任何运行体依赖都不得(SHALL NOT)使用精确版本 pin:精确 pin 在运行体升级后可能解析出第二份同名包,造成同一模块的双实例。

仓库必须(SHALL)提供一项自动检查,在任一 local package 违反上述任一条时失败,并指出具体的 package、字段、依赖名与实际声明。非运行体依赖(如 `react`、`@deepseek-ai/cordis`、`@deepseek-ai/schemastery`)不受本要求约束。

`dshVersion` 升级与 devDependencies、兼容区间的复核必须(SHALL)作为**同一批次**变更。新 `dshVersion` 超出某 package 的区间时,检查失败是**预期的前置门槛**,不得(SHALL NOT)通过放宽检查、豁免个别 package 或临时跳过来"修复";要么以实测证据扩大区间,要么推迟升级。

当上游在新版本族中**移除或拆分**了某个运行体包时,对该包的 peer 声明不得(SHALL NOT)被机械改写为新版本族的同名声明。此种情形必须(SHALL)被识别为接口面迁移:该 peer 必须(SHALL)改为声明其在新版本族中的实际承接包,或在该 local package 不再依赖该接口面时移除。

#### Scenario: 运行体升级后声明未跟进
- **WHEN** `dshVersion` 升级到某 local package 兼容区间之外的版本
- **THEN** 仓库检查失败,并指出该 package、字段与实际声明

#### Scenario: 声明已对齐
- **WHEN** 全部 local package 的 `engines.dsh` 与 dsh peer 同值、区间合法且包含当前 `dshVersion`,devDependencies 等于 `^<dshVersion>`
- **THEN** 仓库检查通过,且不对非运行体依赖提出要求

#### Scenario: 运行体升级仍在兼容区间内
- **WHEN** `dshVersion` 从 `0.2.0-rc.2` 升到 `0.2.1-rc.5`,某 package 的 `engines.dsh` 为 `>=0.2.0-rc.2 <0.3.0-0`,devDependencies 与 peer 尾段已随 pin 改为 `^0.2.1-rc.5`
- **THEN** 该 package 的检查通过,`engines.dsh` 与兼容下界无需改写

#### Scenario: engines.dsh 与 peer 不一致
- **WHEN** 某 local package 的某个 `@deepseek-ai/dsh-*` peer 不等于 `<engines.dsh> || ^<dshVersion>`,或声明了 dsh peer 却没有 `engines.dsh`,或某个 dsh peer 没有同名 devDependency
- **THEN** 仓库检查失败

#### Scenario: 上界写成会接纳下一 minor 预发布的形式
- **WHEN** 某 local package 的区间上界为 `<0.3.0` 或没有上界
- **THEN** 仓库检查失败,要求改为 `<0.3.0-0`

#### Scenario: 拒绝精确 pin
- **WHEN** 某 local package 以精确版本声明运行体包的 peer、devDependency 或 dependency
- **THEN** 仓库检查失败

#### Scenario: 版本族迁移期间的失败不得被绕过
- **WHEN** `dshVersion` 已升级,而某 local package 的 `@deepseek-ai/dsh-*` devDependency 仍为旧的 `^<旧版本>`,或新版本超出其兼容区间,检查因此失败
- **THEN** 该失败 SHALL 被视为本批次未完成的前置门槛,MUST NOT 通过放宽检查、豁免个别 package 或跳过该检查来消除;扩大区间必须有实测证据

#### Scenario: 上游移除的运行体包不得被机械改写
- **WHEN** 某运行体包在新版本族中已被移除或拆分,而某 local package 仍对其声明 peer
- **THEN** 该声明 SHALL 改为其在新版本族中的实际承接包,或在不再依赖该接口面时移除,MUST NOT 被改写为该包在新版本族下的同名声明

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

### Requirement: 第三方决策与工作流资源按精确来源可复现物化
仓库通过 manifest 管理的第三方决策服务包装、OpenSpec schema 或独立工作流 CLI/skills，必须(SHALL)记录上游来源、精确版本或 commit、许可、运行依赖、凭据边界、启用状态、升级复核点与移除路径。sync 必须(SHALL)从所记录来源可复现地物化资源，且不得(SHALL NOT)把 API Key、访问令牌或其它凭据写入仓库、生成文件、部署账本或日志。

第三方 OpenSpec schema 若声明为原样复用，物化后的 schema 内容必须(SHALL)可与所 pin 上游版本核对；独立工作流不得(SHALL NOT)被伪装成 OpenSpec schema。禁用或移除任一资源时，系统必须(SHALL)只撤销其受管部署产物，不影响标准 OpenSpec、其它 workflow、现有 change 或仓库源码。

#### Scenario: 物化精确 pin 的第三方资源
- **WHEN** manifest 启用了 Jev 决策包装、Anvil schema 或 spec-superflow 工作流资源
- **THEN** sync 从记录的精确来源物化对应资源，并可报告其版本、来源和部署状态

#### Scenario: 凭据由本机环境提供
- **WHEN** 第三方决策服务需要 API Key
- **THEN** sync 与运行时只从受支持的本机凭据或环境通道读取，仓库、生成文件和部署账本中不出现密钥值

#### Scenario: 原样 schema 发生本地漂移
- **WHEN** 已部署或仓库保存的原样第三方 schema 内容与所 pin 上游版本不一致
- **THEN** 校验或 sync 报告漂移且不得将其静默视为官方上游内容

#### Scenario: 禁用社区工作流资源
- **WHEN** 用户禁用 Anvil 或 spec-superflow 并重新运行 sync
- **THEN** 对应受管部署入口被可逆移除，标准 OpenSpec、已有 change 和其它定制保持不变

### Requirement: 长期仓库仅保存必要且可维护的派生资产
仓库必须(SHALL)忽略可重建构建输出、OpenSpec checking 的 raw session/history baseline 与批量截图，以及同一架构图的重复重量级导出。长期保留的 checking 内容必须是轻量报告、trail、gate 或复现脚本；仓库每张架构图必须保留一种可直接展示的轻量格式与其可编辑真相源。若原始验收证据仍需审计，报告必须指向 Git 之外的 artifact 位置或说明其留存方式。仓库根目录不得(SHALL NOT)跟踪调试截图或生成的架构说明文件（包括 `.cdp-scratch-shot.png` 与 `worktree-session-architecture.md`）。

#### Scenario: 完成 OpenSpec 验收
- **WHEN** 验收产生 raw JSON、会话历史和一组截图
- **THEN** Git 仅保留可复核的轻量摘要与复现信息，raw evidence 不进入版本控制

#### Scenario: 更新仓库架构图
- **WHEN** 架构变化需要重新生成图形
- **THEN** 开发者更新可编辑图源和唯一的仓库展示格式，不提交同图的 PNG、SVG 与交互 HTML 多套重复导出

#### Scenario: 每张门面图都有图源
- **GIVEN** README 嵌入了总架构图与生命周期图
- **WHEN** 运行 `npm run check:artifacts`
- **THEN** `docs/assets/ohmydsh-architecture.{json,dual.svg}` 与 `docs/assets/ohmydsh-lifecycle.{json,dual.svg}` 均被跟踪，缺任何一个都报告违规

#### Scenario: 根目录遗留产物被重新提交
- **GIVEN** 某次提交重新加入 `.cdp-scratch-shot.png`
- **WHEN** 运行 `npm run check:artifacts`
- **THEN** 检查失败并点名该文件

### Requirement: 定制可声明所需 npm scope 且 sync 在变更前校验
package 定制可(MAY)声明 `npmScopes`:npm scope 名(形如 `@example`)的列表,表示安装该定制需要这些 scope 已配置 registry。sync 必须(SHALL)在加载阶段校验该字段为 scope 名列表,且只出现在 `type: package` 的条目上。对每个启用且声明了 `npmScopes` 的 package 条目,sync 必须(SHALL)在确保 profile 骨架存在之后、任何定制物化动作(agent instructions、顶层 dependencies、package、preset、skill、patch)之前,以 profile 目录为工作目录解析 npm 配置中的 `<scope>:registry`;任一 scope 未配置时,sync 必须(SHALL)报错并以非零退出码结束,错误信息指明缺失的 scope、声明它的条目 id 与 profile 目录,且除 profile 目录与 profile 骨架的创建(DSH 自身的初始化,不属于定制物化)之外,`$DSH_HOME` 不发生任何变化(含部署状态账本的迁移)。sync 不得(SHALL NOT)写入或修改任何 npm registry 配置。禁用条目的 `npmScopes` 不参与校验。

#### Scenario: 所需 scope 已配置
- **GIVEN** 启用的 package 条目声明 `npmScopes: ['@example']`,且 profile 目录的 npm 配置含 `@example:registry`
- **WHEN** 运行 sync
- **THEN** scope 校验通过,sync 继续执行 package 物化,profile 目录中的 `.npmrc` 内容与运行前逐字节相同

#### Scenario: 所需 scope 缺失时在变更前拒绝运行
- **GIVEN** 启用的 package 条目 `q` 声明 `npmScopes: ['@example']`,profile 目录的 npm 配置中不存在 `@example:registry`;profile 已部署其他 package,且公开 manifest 顶层 `dependencies` 新增了一个尚未安装的包
- **WHEN** 运行 sync
- **THEN** sync 以非零退出码结束,错误信息包含 `@example`、`q` 与 profile 目录,profile `package.json` 与运行前逐字节相同(新增的顶层依赖也未写入)

#### Scenario: 全新环境所需 scope 缺失
- **GIVEN** `$DSH_HOME` 下尚无 profile,启用的 package 条目 `q` 声明 `npmScopes: ['@example']`,用户级与 profile 级 npm 配置中都不存在 `@example:registry`
- **WHEN** 运行 sync
- **THEN** sync 以非零退出码结束,错误信息包含 `@example`;profile 骨架可以已被创建,但 profile `package.json` 的 `dependencies` 中不含任何 manifest 定制或顶层依赖

#### Scenario: npmScopes 格式非法时拒绝运行
- **GIVEN** package 条目声明 `npmScopes: ['example']`(缺少 `@`)或非列表值
- **WHEN** 运行 sync
- **THEN** sync 在加载阶段报错并以非零退出码结束,错误信息指明该条目的 `npmScopes`

#### Scenario: 非 package 条目声明 npmScopes 时拒绝运行
- **GIVEN** patch 条目声明 `npmScopes: ['@example']`
- **WHEN** 运行 sync
- **THEN** sync 在加载阶段报错并以非零退出码结束,错误信息指明该条目的 `npmScopes`

#### Scenario: scope 缺失时不迁移旧状态账本
- **GIVEN** `$DSH_HOME` 下只存在旧名称的部署状态账本、不存在当前名称的账本,启用的 package 条目声明的 scope 未配置
- **WHEN** 运行 sync
- **THEN** sync 以非零退出码结束,旧账本文件仍在原位,当前名称的账本文件不存在

#### Scenario: 禁用条目不参与 scope 校验
- **GIVEN** 禁用的 package 条目声明 `npmScopes: ['@example']`,profile 目录的 npm 配置中不存在 `@example:registry`
- **WHEN** 运行 sync
- **THEN** sync 不因该 scope 报错

### Requirement: 仓库测试与本机 overlay 隔离
仓库测试(`npm test`)必须(SHALL)在不读取运行者本机 overlay 的环境下运行:无论运行者的 shell 是否导出 `DSH_LOCAL_MANIFEST`,也无论公开仓库根是否存在 `dsh.yaml.local`,测试进程继承的 `DSH_LOCAL_MANIFEST` 必须(SHALL)指向一个不存在的路径。需要 overlay 的测试必须(SHALL)显式设置自己的 `DSH_LOCAL_MANIFEST`。

#### Scenario: npm test 屏蔽 shell 中的 overlay
- **GIVEN** 运行者 shell 导出 `DSH_LOCAL_MANIFEST` 指向一个存在的 overlay 文件
- **WHEN** 执行 `npm test`
- **THEN** 测试进程观察到的 `DSH_LOCAL_MANIFEST` 指向的路径不存在

#### Scenario: 测试运行中不读取公开仓库根的 overlay
- **GIVEN** 公开仓库根存在一个声明非法顶层字段的 `dsh.yaml.local`
- **WHEN** 执行 `npm test`
- **THEN** 以公开仓库根为 repo 运行的清单与 sync 类测试不因该文件报错

### Requirement: manifest 消费脚本自行读取 .env.local 中决定部署内容的变量

sync、插件升级检查/自动升级、启动清单三个 manifest 消费脚本启动时，必须(SHALL)读取所在仓库根目录的 `.env.local`（存在时）。读取只针对**决定部署内容的变量**：`DSH_LOCAL_MANIFEST`，以及合并 overlay 后 manifest 中各定制 `enabledEnv` 声明的变量名。

读取与填充规则：

- 其余变量（含 `DSH_HOME`、`DSH_PROFILE`、`DSH_BIN`）必须(SHALL NOT)不因本要求被读取或设置。
- 调用方环境中已设置的变量（含空字符串）必须(SHALL)优先，不得(SHALL NOT)被 `.env.local` 覆盖。
- `.env.local` 必须(SHALL)按字面值解析，不得(SHALL NOT)执行 shell。
  - 支持 `KEY=VALUE`、`export KEY=VALUE`、单引号字面值、双引号值与 `#` 注释。

白名单变量的值无法按字面值确定时，按以下规则处理。无法确定的情形包括：未加引号或双引号内含 `$` 或反引号、未加引号且以 `~` 开头、引号未闭合。

- sync 与插件升级必须(SHALL)报错并以非零退出码结束。
  - 错误信息指明文件、行号与变量名，不得(SHALL NOT)包含该值。
  - `$DSH_HOME` 不发生任何变化。
- 启动清单必须(SHALL)忽略该值，在标准错误输出说明原因，并以退出码 0 结束。

来源提示：sync 每采用一个来自 `.env.local` 的值，必须(SHALL)在输出中注明变量名与来源为 `.env.local`，不得(SHALL NOT)打印该值。

#### Scenario: 裸跑 sync 采用 .env.local 中的 overlay 路径
- **GIVEN** 仓库根 `.env.local` 含 `export DSH_LOCAL_MANIFEST=<R>/dsh.yaml`，该 overlay 声明启用的定制 `q`，调用方环境未设置 `DSH_LOCAL_MANIFEST`
- **WHEN** 直接运行 `node scripts/sync.mjs`
- **THEN** `q` 被物化，输出包含 `DSH_LOCAL_MANIFEST` 与 `.env.local`，且不包含 `<R>`
- **AND** 连续第二次运行不产生变化

#### Scenario: 调用方显式设置的值优先
- **GIVEN** `.env.local` 设置 `DSH_LOCAL_MANIFEST=<R>/dsh.yaml`，调用方环境设置 `DSH_LOCAL_MANIFEST=`（空字符串）
- **WHEN** 运行 sync
- **THEN** 不加载 `<R>` 下的 overlay

#### Scenario: .env.local 中的 enabledEnv 开关生效
- **GIVEN** 某定制 `enabled: false` 且声明 `enabledEnv: DSH_XXX`，`.env.local` 含 `DSH_XXX=1`，调用方环境未设置 `DSH_XXX`
- **WHEN** 直接运行 sync
- **THEN** 该定制按启用物化

#### Scenario: overlay 条目声明的 enabledEnv 同样从 .env.local 读取
- **GIVEN** `.env.local` 设置 `DSH_LOCAL_MANIFEST` 指向的 overlay 中某条目 `enabled: false` 且声明 `enabledEnv: DSH_YYY`，`.env.local` 含 `DSH_YYY=1`
- **WHEN** 直接运行 sync
- **THEN** 该 overlay 条目按启用物化

#### Scenario: 非白名单变量不被读取
- **GIVEN** `.env.local` 含 `DSH_HOME=/elsewhere`，调用方环境设置了另一个 `DSH_HOME`
- **WHEN** 运行 sync
- **THEN** 部署目标仍是调用方的 `DSH_HOME`，`/elsewhere` 下不产生任何文件

#### Scenario: 白名单变量含 shell 展开时 sync 拒绝运行
- **GIVEN** `.env.local` 含 `DSH_LOCAL_MANIFEST=$HOME/private/dsh.yaml`，调用方环境未设置该变量
- **WHEN** 运行 sync
- **THEN** sync 以非零退出码结束，错误信息包含 `.env.local`、行号与 `DSH_LOCAL_MANIFEST`，`$DSH_HOME` 下文件树不变

#### Scenario: 白名单变量含 shell 展开时启动清单降级
- **GIVEN** 同上的 `.env.local`
- **WHEN** 运行启动清单
- **THEN** 清单以退出码 0 结束，不列出 overlay 条目，标准错误输出包含 `DSH_LOCAL_MANIFEST`

#### Scenario: 非白名单行的 shell 语法不影响运行
- **GIVEN** `.env.local` 含 `DSH_OPEN_APP="$HOME/Applications/X.app"` 与 `DSH_LOCAL_MANIFEST='<R>/dsh.yaml'`
- **WHEN** 运行 sync
- **THEN** sync 成功，并按 `<R>/dsh.yaml` 加载 overlay

启动器与上述裸 manifest 消费脚本 SHALL 共用内置模块可加载的词法解析器，但采用显式的严格/白名单兼容模式。启动器严格校验全文件；裸脚本保持本要求的白名单、调用者优先和宽容非白名单行语义，不执行任何 Shell。文档 SHALL 明确同一个含非白名单 Shell 表达式的文件可以被裸 sync 接受而被 dsh build 拒绝，不能用“统一解析”静默扩大裸脚本读取范围。

#### Scenario: 严格启动入口与白名单裸入口边界明确
- **GIVEN** 文件包含非法非白名单 Shell 行与合法部署白名单值
- **WHEN** 分别调用 dsh build 与裸 node scripts/sync.mjs
- **THEN** 前者副作用前拒绝；后者按白名单正常执行且不应用非法行，共享解析模块不改变各入口覆盖优先级

### Requirement: 公开仓库不硬编码组织专属值

公开仓库的源码、manifest、规范与文档 SHALL NOT 包含组织专属的域名、包源地址、内部工具名或员工标识。需要这类值的能力 SHALL 以通用逻辑实现，并通过插件行 `config` 等部署配置接收具体值；具体值 SHALL 由私有 overlay 提供（例如一个按行 id 覆盖插件行的 patch）。只对单一组织有意义的整项能力 SHALL 整体放在私有 overlay 中。示例值 SHALL 使用 `*.example` 等保留域名。

#### Scenario: 组织域名经 overlay 注入
- **WHEN** 某插件需要识别组织的代码托管 host
- **THEN** 公开源码只读取插件行 `config`,真实 host 写在私有 overlay 的 patch 中

#### Scenario: 组织专属能力整体私有
- **WHEN** 某 skill 依赖只有该组织才有的内部 CLI
- **THEN** 该 skill、其 manifest 条目与规范都放在私有 overlay,公开仓库不留痕迹

### Requirement: local package 的构建输入可声明文件或目录

local package 的 `buildInputs` SHALL 是相对其所属根的路径列表，每个条目可以是普通文件或目录。sync SHALL 在源码预检时按条目的实际类型判定：条目不存在，或既不是普通文件也不是目录（例如 FIFO、socket）时，MUST 报错并以非零退出码结束，且 `$DSH_HOME` 不发生任何变化。条目路径解析符号链接后 MUST 位于所属根之内；overlay 条目的路径相对 overlay 根解析，公开条目相对公开仓库根解析。

构建输入哈希 SHALL 在 local package 自身输入之后，按条目路径字符串字典序依次计入（条目的书写顺序不影响结果，重复条目各计一次）：

- 文件条目：编码与本 requirement 引入前完全相同（`repo:<条目路径>\0` 后接文件内容），local package 自身输入的选择规则与编码也保持不变，使既有部署的哈希不因本 requirement 变化；
- 目录条目：先计入 `repo-dir:<条目路径>\0`，再按所属根下相对路径字典序计入该目录下每个被收录普通文件的 `<相对路径>\0` 与内容。遍历 SHALL 复用现有 `collectFiles` 默认行为，仅跳过名称以 `.` 开头的条目与名为 `node_modules` 的条目，不添加目录输入专用排除规则；普通的嵌套 `lib`、`test` 文件 SHALL 计入。目录内部的符号链接（不论指向何处）SHALL 不跟随、不计入。

消费者 SHALL 显式选择源码目录及所需配置文件作为输入范围；sync 不自动识别测试或产物。条目范围之外或默认跳过的内容只是不改变**该目录条目**的哈希贡献；它若同时经其他途径计入（local package 自身输入或其他条目），这些途径照常生效。构建产物新鲜度的独立判定（「构建产物必须可证明与当前源码同代」）不受本 requirement 影响。

#### Scenario: 目录内被收录文件变化触发重建
- **GIVEN** local package `a` 的构建脚本读取 `packages/lib-x/src/index.ts` 并写入自身产物，`buildInputs` 含目录 `packages/lib-x/src` 及实际使用的包/构建配置文件，已完成一次 sync
- **WHEN** 修改 `packages/lib-x/src/index.ts` 后再次运行 sync
- **THEN** `a` 被重新构建，部署副本中的产物反映新内容

#### Scenario: 目录内新增、删除或改名文件改变哈希
- **GIVEN** 同上
- **WHEN** 分别新增 `packages/lib-x/src/extra.ts`、删除它、把 `src/index.ts` 改名为 `src/main.ts`
- **THEN** 每一步后计算的构建输入哈希都与上一步不同

#### Scenario: 范围外与默认跳过内容不改变目录条目的哈希贡献
- **GIVEN** `a` 的 `buildInputs` 只列源码目录 `packages/lib-x/src`，且 `packages/lib-x` 不在 `a` 自身目录内；`a` 的产物存在且与成功构建记录一致，部署副本一致，其他输入与定制均未变化
- **WHEN** 只修改范围外的 `packages/lib-x/test/x.test.ts`、`packages/lib-x/lib/index.js`，目录内默认跳过的 `src/.cache/x`、`src/node_modules/x.js`，并在可遍历的 `src/` 下新增指向根外文件的符号链接
- **THEN** 构建输入哈希不变，再次运行 sync 输出无变化，`a` 不被重建

#### Scenario: 嵌套 lib 与 test 源码被收录
- **GIVEN** `buildInputs` 含 `packages/lib-x/src`，其下有普通文件 `lib/core.ts` 与 `test/helper.ts`
- **WHEN** 分别修改这两个文件并计算构建输入哈希
- **THEN** 每次修改均改变哈希，不因目录名为 lib 或 test 而忽略

#### Scenario: 空目录条目的哈希稳定且不同于无条目
- **GIVEN** `packages/empty` 是空目录
- **WHEN** 分别计算 `buildInputs: [packages/empty]` 与不含该条目时的构建输入哈希，并重复计算前者
- **THEN** 前者两次相等，且与后者不同

#### Scenario: 条目书写顺序不影响哈希
- **GIVEN** 文件条目 `f.txt` 与目录条目 `packages/lib-x`
- **WHEN** 分别以 `[f.txt, packages/lib-x]` 与 `[packages/lib-x, f.txt]` 计算构建输入哈希
- **THEN** 两者相等

#### Scenario: 目录条目不存在时预检失败
- **GIVEN** local package `a` 的 `buildInputs` 含 `packages/missing-dir`
- **WHEN** 运行 sync
- **THEN** sync 以非零退出码结束，错误信息包含该绝对路径，`$DSH_HOME` 文件树不变

#### Scenario: 既非文件也非目录时预检失败
- **GIVEN** `buildInputs` 含一个 FIFO
- **WHEN** 运行 sync
- **THEN** sync 以非零退出码结束，错误信息包含 "regular file or directory"，`$DSH_HOME` 文件树不变

#### Scenario: 原有文件条目仍通过预检
- **GIVEN** `buildInputs` 只含普通文件条目
- **WHEN** 运行 sync
- **THEN** 预检通过，行为与本 requirement 引入前相同

#### Scenario: 目录条目越出所属根时拒绝运行
- **GIVEN** `buildInputs` 含一个解析符号链接后位于所属根之外的目录
- **WHEN** 运行 sync
- **THEN** sync 报错并以非零退出码结束，不产生任何 profile 变更

#### Scenario: overlay 目录条目按 overlay 根解析
- **GIVEN** overlay 根与公开仓库根下都存在 `packages/lib-x`，内容不同；overlay 条目 `q` 的 `buildInputs` 含 `packages/lib-x`
- **WHEN** 只修改公开仓库根下的 `packages/lib-x/src/index.ts`
- **THEN** `q` 的构建输入哈希不变；修改 overlay 根下的同名文件则使其改变

#### Scenario: 既有文件条目的哈希保持不变
- **GIVEN** 测试中冻结了本 requirement 引入前的构建输入哈希算法，fixture 含多个文件条目、一个重复条目，以及一个同时属于 local package 自身输入的文件条目
- **WHEN** 在同一 Node 进程中用冻结算法与新算法分别计算
- **THEN** 两者相等

### Requirement: manifest 条目说明以人读摘要为准
`dsh.yaml` 的 `note` 字段只承担人读说明，不被任何程序作为数据消费（启动清单优先读 `brief`）。每个 `enabled: true` 的 `customizations` 条目必须(SHALL)声明非空 `brief`，长度不超过 80 个 Unicode code point。每条 `note` 必须(SHALL)不超过 600 个 Unicode code point，内容限于：上游来源与许可（第三方）或对应 OpenSpec change 名（自研）、信任面要点、升级复核点、回滚或移除路径。当其它 current spec 对某条目的 `note` 规定了必须记录的事实类别（例如 `dsh-openspec-session` 对 `dsh-openspec` 条目的要求）时，`note` 必须(SHALL)同时满足该 spec 与本长度上限。审查过程、逐版本历史与实测记录不得(SHALL NOT)写入 `note` 或条目上方的 YAML 注释，应由 git 历史与 OpenSpec change 承载。

#### Scenario: 启用条目都有简短 brief 与受限 note
- **GIVEN** 已应用本 change 的 `dsh.yaml`
- **WHEN** 测试加载 manifest 并遍历启用的 `customizations`
- **THEN** 每个条目的 `brief` 为非空字符串且不超过 80 code point，每个 `note`（若存在）不超过 600 code point

#### Scenario: note 重新膨胀
- **GIVEN** 某次升级把完整审查过程写回某条目的 `note`，使其超过 600 code point
- **WHEN** 运行仓库测试
- **THEN** 测试失败并点名该条目 id 与实际长度

#### Scenario: 其它 spec 要求的事实类别被精简掉
- **GIVEN** `dsh-openspec` 条目的 `note` 删去了升级复核点
- **WHEN** 运行仓库测试
- **THEN** 测试失败，报告该条目缺少 `dsh-openspec-session` 要求的事实类别（测试以固定关键词集合检查 upstream、license、telemetry、credential、upgrade、removal 六类是否各至少出现一次）

### Requirement: note 精简迁移不改变 manifest 的机器可读结构
对 `dsh.yaml` 进行 note 精简的迁移必须(SHALL)保证：分别解析迁移前（迁移开始时的 git 版本）与迁移后的 manifest，删除每个条目的 `note` 与 `brief` 后两者深度相等。该检查是一次性迁移验收，由可重复执行的命令完成并把结果记入本 change 的 `verify.md`，不作为长期回归测试（后续 pin 与配置更新属于正常演进）。

#### Scenario: 迁移前后结构等价
- **GIVEN** 迁移开始时的提交 `<base>` 与迁移后的工作树
- **WHEN** 执行 `node scripts/maintenance/manifest-structure-diff.mjs <base>`
- **THEN** 命令以退出码 0 结束并输出 `structure unchanged`

#### Scenario: 迁移误改字段
- **GIVEN** 迁移过程中某条目的 `version` 被误改
- **WHEN** 执行同一命令
- **THEN** 命令以非零退出码结束，并输出差异路径（如 `customizations[3].version`）
