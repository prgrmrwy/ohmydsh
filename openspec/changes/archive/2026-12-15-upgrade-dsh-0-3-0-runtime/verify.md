# 升级验收记录

## 旧版对照

回退点为 `0fa79220` 的 manifest、锁文件和本地源码，DSH 0.2.2-rc.1，btw 1.3.2，better-sidebar 0.30.1。按该提交的 `dsh.yaml` 过滤 `enabled: true` 取完整清单，含 51 项定制和 spec-superflow、jev、anvil 三项资源。还原运行体不恢复数据，发生写入后的回退按设计中的离线恢复顺序执行。

2026-12-13 在 Linux、Node 24.22.1、npm 12.2.1 上执行 `ws promote` 后，Pet 解析本包 Zod 4.4.3，原共享依赖 4.6.5 下的编译错误不再出现。根 `npm test` 初跑 810 通过、2 失败、2 跳过。缩短 Magpie 说明并补齐双语插件索引后 812 通过、2 跳过。`npm run check:artifacts` 通过。各包在独立测试 home 下先跑 collab-kernel，再逐包执行 `npm run <typecheck|build|test> --workspace <包名>`，subscriptions-sandbox-shim 只有 test。52 项初跑仅 Pet test 失败，npm 12 的 `pack --json` 返回按包名索引的对象。兼容旧数组后类型检查和独立安装测试 6/6 通过。

Pet 全量复跑 3623 通过、27 跳过，至此 52 项均有通过结果。首次隔离构建因 pnpm 11.24.0 拒绝 @google/genai 和 protobufjs 的安装脚本而失败。仅在隔离构建命令设置 `pnpm_config_ignore_scripts=true` 后成功，第二次报告 `no changes`。未批准脚本，默认新环境的此项限制仍在。

`ws prepare-preview` 后用工作树启动器在 3262 端口运行旧版。未认证访问返回 401。Chromium 141 已认证首屏可见 Magpie 用量、AUTO、宽度选择和侧栏，设置含记忆、订阅、系统时钟、驾驶舱和 Pet。插件详情实际挂载生图渠道与工作台开关。输入 `/btw` 出现命令，要求只返回一次性标记，响应位于 `btw-bubble` 内的 `btw-answer`，刷新后页面无该答案。未选择会话时 Worktree 状态请求返回 400，保留为旧版对照。仅停止此次预览。以上未验证完整请求历史、计费或其他未列出的手工步骤。

## 迁移核查范围

目标 npm 包的 `docs/upgrade-guide` 按升级前版本分组。从 0.2.2-rc.1 到 rc.5、0.2.3-alpha.1 到 alpha.4、0.3.0-alpha.1 共 10 段 154 个版本主题。并行变更中保留 Locus 换绑、引用读取和工作区选择的现有行为，Collab 不接管跨机传输，依赖安装不擅自接受 pnpm 构建脚本。以当前提交的实际接线为准。

## 旁问切换前的实测补充

旧宿主重新启动后，新建一条合成主会话。首轮要求原样返回标记，空闲时输入 `/btw` 并要求只返回另一标记。第二轮要求逐行输出数字及末尾标记，确认停止按钮可用时再发带独立标记的 `/btw`。两次均收到独立答案气泡。重新加载并用新浏览器从侧栏再次打开同一会话，两条主回复都恢复，第二条含数字末项和末尾标记，主历史未出现两个旁问标记。此证据限于可见历史。另在 VM 中取两版发布物的 tool-guard 段，默认配置下对已认领子对象调用 guard，read、bash、apply_patch、发往兄弟均拒，直接父 ID 放行，1.4.7 的双字段冲突也拒。未实际执行这些工具。

## btw 1.4.7 独立候选

保持旧宿主，旧版回退点 `531c47ee`。注册表 SHA-512 与本地包一致。两版直接运行依赖仅 schemastery，无安装钩子。新版插件可把当前轮工具输入和结果放入模型上下文，截断不等于脱敏。默认向父会话回传受目标守卫和提示词约束，未配置额外工具。新版本范围对目标预发布版的判断取决于加载器，0.3 上仍须实测。

同一隔离环境两次构建，第二次无变化。空闲和忙时旁问复用前述步骤，气泡均返回，刷新后两条主消息仍在，无旁问标记。选中主回答，用原生旁问按钮要求返回选中文字，命令请求含选区，气泡与选区相符。用 Chromium 拦截 `/api/commands/execute`，请求由宿主完成后丢弃响应，确认同源 GET 返回 200 且气泡恢复。未登录查询为 401，同一任务换会话 ID 为 `not-found`。该查询依赖宿主认证与会话、任务二元组，未证明对同一 Host 内已知完整二元组的调用者另有隔离。临时禁用构建后命令数为 0、路由 404。恢复后启动清单和命令各一份，路由 200，第二次构建无变化。未合入或上线。

## 旧版补测与证据边界

保留 `e067de2a` 在旧宿主的隔离候选，按用户决定暂不上线。新浏览器重新打开合成会话，标题旁只有一个复制按钮，实际读回的剪贴板与完整 ID 相等。提供方图标、宽度、侧栏、Pet 挂载标记存在。依次切换 Magpie、订阅、侧边卡片、出口守卫、系统时钟、自动模型路由、驾驶舱、记忆、模型，内容变化且未显示加载错误。临时回环 HTTP 与 WebSocket 服务返回固定标记。代理、服务发现、Service Worker、Pet status 与 Memex eval/status 三组请求分别为匿名 401、已认证错误 Origin 403、同源 200。第四组单独保留认证和正确 Origin，仅省略 Sec-Fetch-Site。代理、服务发现与 Service Worker 返回 403，Pet 与 Memex 返回 200。WS 前两组拒绝，第三组成功收到标记。另在 Chromium 临时页面直接插入带 data-dshls 的同源 iframe。未激活 Service Worker 时代理响应为 200 但未显示正文。按插件作用域 `/dsh-local-service/` 注册并等待激活后再嵌入，实际从 iframe 的 body 读到回环服务标记。

对照测试可从对应包用 Vitest 按文件名重跑。AUTO 的 policy-host.integration 76 项、Memex 的 eval-judge-runtime 20 项、Collab 的 integration 18 项、Worktree 的 guard 16 项和 source-binding 9 项通过。Pet 的 breaking-cutover 证明答疑群与普通群共用 Locus，老 QA mock 不能证明生产排队。locus-official-queue-turn 已验证忙时用户消息下一轮和精确 ID，locus-startup-official-cold-read 仅证明重新读取，locus-access-mode 与 locus-management 用模拟对象检查目标隔离及缓存命中。下列补测覆盖共用端口、访问模式与缓存。两个群入口的忙时验证和 1.4 适用范围见后文。

- 以 locus-child-preset-runtime 的旧版插件组合、Pet 子会话适配器和记录请求的假模型启动独立 Node 进程，建父子并完成首轮后退出。第二个进程复用相同临时 JSONL 目录，resume 原父，向原子会话排入用户消息，阻塞模型流再追加追问。放行前只认领一条，放行后第 2、3 轮的两条 user 认领 ID 分别匹配回执，恢复的 locus-child 请求带首轮内容，无父级结算通知。这里直接调用共用投递端口，未接外部群聊。
- 旧版访问模式补测沿用上述组合，两个入口各用一个适配器。接入 Pet 的访问变更函数和实际存活、轮次、收件箱检查，用 locus-access-mode 的 FakeRepository 模拟历史写权限行，运行中的工具仍限定为 safe。默认开关拒绝授予完全访问（INVALID_REQUEST），保留该开关测试降为只读。在首进程和从独立首轮日志重启的进程中分别冷唤醒 A，阻塞 A 和兄弟 B，再给 A 排入追问。A 忙且有待处理输入时返回 LOCUS_BUSY，修订号仍为 3，未调用 CAS。让 A 处理完并自然退出后再降级，进入 CAS 时 A 已不存在，B 仍为原对象。只写一次，A 修订号变为 4，B 的行未变。没有覆盖活跃实例的主动释放或真实数据库竞争。
- 用旧版官方 SQLite 内存库、持久投影缓存与 zstd JSONL 写一条手动标题事件，移除 live session。提取 Pet 的 peek 函数交给编译后的 createLocusSessionDescriber，对照 inspect 和完整日志 decodeStoredLog 调用数。原缓存、仅将缓存 formatVersion 减一模拟前代，均取到标题且两项计数均为 0。只改变缓存 createdAt 使生命周期失配，两项各为 1，正文恢复相同标题。计数不含头部解压。

## 裸 0.3.0-rc.1 与单插件探针

不更改仓库运行体。独立安装 node-linux-x64 24.22.3 和 @deepseek-ai/dsh 0.3.0-rc.1，使用独立 HOME、DSH_HOME、工作目录、模拟密钥和回环 DeepSeek Messages 流服务。Cordis 4.2.0，agent-loop、session-store、agent-team、subagent、tool-registry-native 都是 0.3.0-rc.1。用 `dsh web --host 127.0.0.1 --port 0 --no-open` 启动，匿名 401，打印的认证入口可打开。选临时目录发送普通消息，首请求收到 33 个工具，含 apply_patch，无 spawn_teammate。返回本地 read 调用，第二次模型请求包含临时文件标记，页面完成 1 轮 2 步，SIGTERM 后进程退出码 0。模型端使用 Messages SSE，误用 Chat Completions 事件时得到 MALFORMED_RESPONSE。随后仅加装 btw 1.4.7，命令一份、查询 200、气泡收到模型回答，同样的 read 未带回文件标记。未使用真实模型账号验证此组合。

独立 Context 挂载官方 session-store、JSONL、session-data-persisted、projection、query、agent、LLM、system-prompt、tools、native registry、agent-loop（agents 为 null）、fs-local、working-directory、subagent 和 in-process spawn。用可阻塞适配器创建同父 A 与 B。A 自然退出，保持 B 运行，用 `subagents.prompt` 的 queue 模式冷唤醒 A，再调用旧 A 的 dispose，确认新 A 存活。目录的 `parentId`、头的 `parentSession`、本地 start 的 `parentSessionId` 一致，origin 为 subagent，rootOf 返回原父对象。A 在第 2 轮已认领冷唤醒的用户消息。阻塞模型流时再次 queue，放行前未认领追问，放行后第 3 轮认领追问，来源 user，rpcId、messageId 与请求和回执匹配。观察精确新对象被 disposed、相同 runId 的正常 end、注册表不再有 A、B 仍为原对象。另一轮以父身份 interrupt，在放开阻塞 450 ms 后目标仍驻留、后续消息尚未认领，B 未变。该观测无法推断永久驻留或空闲释放失败。

中断对照使用同一套阻塞模型。在有追问组，450 ms 后 nextTurn 中仅有原追问回执 ID，nextStep 为空。再排入一条新的用户消息，第 3 轮先认领原追问，第 4 轮再认领新消息，原冷恢复对象随后退出。无追问组在第 2 轮阻塞时中断，放开模型流后确认该对象 disposed、注册表无 A、对应 runId 的 end 为 aborted。两组均确认 B 对象未变。新输入仅用于观察队列，不能作为生产释放手段。

冷恢复回执没有当前释放句柄。不能用中断或旧句柄代替退出证明。访问模式变更时，若冷恢复实例仍驻留且无法证明可安全单独释放，返回 LOCUS_BUSY，保留绑定与修订号。具备已核实的当次句柄时按设计单独释放。无论主动还是自然退出，均须阻止并发唤醒并在 CAS 前重新确认目标已退出。裸宿主的释放接口与限制见下文 2.2。Pet 内的单实例释放、并发再唤醒与 CAS 留给 3.7，AUTO 完整接线与重试撤权留给 3.5。

在独立 Cordis Context 加载官方 `dsh-tool-subagent/model-selection-settings`，确认没有 current 方法。allowedRoutes 禁用返回 undefined，启用单项返回独立副本，启用空列表及重复项均抛 INVALID_MODEL_SELECTION_SETTINGS。AUTO 插件接线与重试撤权仍待验证。

官方 tool-fs 默认注册 read、write、edit 和 apply_patch，显式 applyPatch 为 false 后只移除最后一项。NativeToolRegistry 的 getAll 和 PtcToolRegistry 的 bindings 在两个配置下分别一致，PTC 根的 getAll 始终只有 run_code。这里验证未分作用域的注册表，未覆盖 Pet 预设与实际嵌套执行。

## 图像生成设置对照

保留 dsh-image-gen 0.12.6。旧预览与单独安装该插件的 0.3 空白 Web profile（独立 HOME 和 DSH_HOME，忽略安装脚本，未装 btw）都从侧栏「插件 → 已安装插件 → 查看 dsh-image-gen」进入详情。这里与 manifest 说明的「设置 › 插件」有差异。两端首次打开和重载后各有一处图像生成设置，版本来源一致，设置行内均有 16 个 input 或 select，含 OpenAI 兼容入口。0.3 上客户端打印 canvas bundle，启用状态为真，展开兼容渠道后控件增至 25 个，默认提供方未切换。将隔离配置中保存到工作区的勾选取消并重载，再恢复并重载，分别读回 false、true。未填密钥，未触发出图或连接测试。旧设置依赖名的静态差异未复现为页面故障，无需据此禁用或报障。完整组合仍须回归。

在同一 0.3 图像插件组合中，模拟 Messages 服务收到 40 个工具声明，包含 generate_image、generate_images、edit_image。实际执行的是读取合成文件，未验证图片生成结果。

## 搜索提供方与自动计费

用 Node 24.22.3 分别加载官方 0.2.2-rc.1 的 web-search-deepseek 和 0.3.0-rc.1 的 web-deepseek-api，后者接真实 DeepSeekAuth，计费取 auto。模拟会话路由、凭据存储和账号服务，用内存 fetch 替身核对目标地址、鉴权种类与调用次数，未联网计费。每版按三条路由与 Key、账号各有无交叉运行 12 组。

| 模型路由 | 旧 deepseek-official | 目标 deepseek-search-api |
| --- | --- | --- |
| DeepSeek API Key | 只用 Key | 只用 Key |
| DeepSeek 账号 | 先账号，缺失时用 Key | 同旧版 |
| 模拟 Magpie | 只用 Key | 先 Key，缺失时用账号，可能产生账号费用 |

各组 ready 与实际选择一致。没有可用凭据时返回 WEB_PROVIDER_CREDENTIAL_MISSING，零请求。成功时旧版请求指定的搜索地址下的 /messages，目标只请求所选凭据对应模型服务源站下的 /v1/tools/search，不带模型路径前缀。移除账号模型连接后，模拟 Magpie 仅有账号时使用 DEEPSEEK_BASE_URL 的源站。模拟请求中途账号注销并使 fetch 失败，收到已登出提示，移除账号后下一次调用被拒。

旧版另取 tool-web 注册的 when 条件，12 组结果与 ready 一致。目标在同一模拟 Magpie Agent 上触发凭据引用更新，依次无凭据、只有 Key、只有账号、均撤销，官方 AgentToolRegistry 中 web_search 依次隐藏、显示、显示、隐藏。上述探针直接指定各版提供方，完整组合还需检查实际配置和模型首请求。

## 工作树与 Pet 工具对照

- 旧版 worktree-session 复跑 git-operation、source-binding、recovery、archive、repo-clean、merge-proof、http、guard、agent-loop-context 共 65/65。临时 Git 仓库覆盖创建、恢复、身份失效拒绝、归档状态、脏树和未合入保护。独立 AgentLoop 夹具覆盖继承、清理后工具拒绝和解除，HTTP 测试覆盖不可信来源。补丁路径和切换目录为守卫级测试，真实绑定会话的目标版工具调度仍待验证。
- 旧版 Pet 的 locus-project-read-guard、locus-child-preset-runtime 共 19/19。另用两版官方 workingDirectory.set 把合成会话切到原目录内的子目录。保持 header.cwd 不变，分别对官方 glob、grep 省略 path，截获 subprocess.spawn 参数后停止。两版本地调用的 cwd 都是子目录。Pet 的 project-read-guard.ts 只读 header.cwd，与实际工具选择目录的依据不同。迁移时必须证明默认目录仍在授权范围内，无法证明时拒绝。本探针未测试远端执行或实际读取文件。
- 直接收集执行器所用 tool-subagent-control 的注册项，在真实父子实例上调用工具定义。旧版提供 list_agents、send_message、interrupt_agent，自中断返回 UNAUTHORIZED，父用 agent_id 中断阻塞的子会话，观察到 aborted。0.3 显式 interrupt=true 时另有 wait_agent，兄弟按名称中断 A 返回 UNAUTHORIZED，父用 agent 参数传 A 的名称后收到 accepted，放开模型流后匹配到 A 的 aborted 和销毁，B 实例未变。interrupt=false 时仅移除 interrupt_agent。该开关需与部署组合中的其他工具注册一起核验，尚未挂载完整执行器 preset。

## 旧版入口与重载补测

- Chromium 重新打开 Magpie 设置，重载前后各一个同名入口，对话框都包含线路、生图、用量、模型和复制相关文案。宽度、侧栏与 Pet 各一个挂载标记，提供方图标均为三个。分别打开右侧边栏，筛选可见的「文档/资料」入口，首次和重载后各一个，点击后能看到当前会话、链接、制品及空状态。隐藏的工作台卡片不计为可见入口。没有提交设置或复制凭据。路由、目录映射和推理档位以 Magpie 的 catalog-mapping、catalog-sync、default-effort、owner-routes、owner-catalog-mapping、provider-order 六套测试对照，29/29 通过，未发起真实推理。
- Pet 补跑 breaking-cutover、locus-migrated-qa、locus-host-wiring、locus-delivery、locus-delivery-accept-v20、locus-first-delivery-publication-sqlite、locus-official-queue-turn、locus-startup-official-cold-read，61/61 通过。迁移夹具首次及重启后都找回原问答群，分别用问答群和普通群 ID 调用 ensureEntry，均复用同一主会话，只有一个活跃配对，建群计数为零。旧 QA 入口归并和官方队列的忙时、冷读结果分层验证，未向外部群投递。

## 0.3 候选依赖与公共装配（3.2，禁止部署）

- 在隔离工作树使用 Node 24.22.3 和 0.3.0-rc.1。Worktree Session 类型检查、构建和 234 项测试通过。Memex 六个离线文件 37/37，通过显式启用 Team 的无门禁正控。启用和缺席 Team 的两个裁判用例均在已移除的 `isOwnedBy` 处失败。生产离线用例还需按实际 JSONL 实例和版本识别后端，两项留给 3.6。
- Pet 工具作用域、执行守卫及中止后冷读等八个文件 62/62，主会话专项 2/2。恢复后注册的 `interrupt_agent` 对普通会话可见、对主会话不可见。主会话自有 `apply_patch`、`interrupt_agent`、`team_task_create` 均未执行，协作正控可用。这里只验证原生注册表，PTC 与真实工作树另见 3.8 验收要求。
- AUTO 四个集成文件 103/114，失败涉及空种子、子路由、取消、恢复和重试（3.5）。Pet 构建仍有七处类型错误，涉及 QA 激活和连接接口。直接运行源码测试还发现初次入队认领、子预设 inbox 和 HTTP 鉴权失败（3.7、3.9）。以上结果不能用于放行组合启动。
- Collab 的 `test:components` 仍有两个活跃的 `.mjs` 入口未迁移。`component-seams.test.mjs` 从 `dsh-session` 导入已移除的默认导出，写入和冷读装配均需更新。`support/controller-harness.mjs` 仍装载旧 Session 插件，`controller-seams.test.mjs` 还调用 `isOwnedBy`。3.6 将两条路径与身份校验一起迁移和验证。`test:host` 先运行固定 0.2.0-rc.2 的 `released-host-seams.mjs`，`official-composition.mjs` 也使用旧 Session 装配，不计为目标版验证。3.6 需另行确认实际 0.3 官方组合。
- 扫描 packages 的 TS/TSX 源码与测试，未发现旧 native executor、实验 Team 包、Session 默认导入、`tools.schemas` 和 `ctx.root`。AUTO 的 `host-capability-probe.mjs` 和 `host-probe-children.mjs` 明确检查 0.2.0-rc.2，`probe-managed-identity.mjs` 复现旧版 `spawn_teammate` 与 catalog 的反例。三者由外部指定旧依赖目录，未接入当前包的构建和测试，保留作历史材料，不作为 0.3 验收依据。AUTO 对该旧工具名的处理和模拟用例随 3.5 核对。Pet 主会话保留对同名自有工具的拒绝。启动器单独在 3.3 迁移。

- 停止旧隔离预览后，将清单和两个官方包切到 0.3.0-rc.1。逐一下载 skill-filesystem、mcp-client、better-sidebar 0.34.1 的 npm 归档，重算 SHA-512 与注册表及清单匹配。定制顺序、启用状态、自动更新不变。侧栏仍声明 React 18，实际宿主加载、CLI 下载触发条件与网络权限需在组合验收中复核。
- 15 个声明宿主范围的包切换到 `>=0.3.0-rc.1 <0.4.0-0`，按 0.x 不兼容升级提高次版本。collab-kernel 与两个 cockpit shim 没有 DSH peer，未改声明。旧锁与新版 Cordis 冲突，在临时目录保留无关锁项、重解宿主相关依赖，再回根目录用 npm 12 生成锁。`npm ci --ignore-scripts`、`npm ls --all` 通过，锁内 115 个 DSH 家族包均为目标版且未嵌套，Zod 仅 4.6.6 一份。
- 运行体来源、退役兼容环境、包自包含及 peer 等五个根测试文件 30/30。React 19 类型修正后 system-clock、home-network-model-guard 的类型检查和构建通过，测试分别 21/21、96/96。首次完整工作区复查还剩 38 条类型错误，涉及 AUTO、Collab、Host 浏览器、Magpie、Memex 和 Pet。此处仅记录迁移起点，未进行候选组合部署或认定插件兼容。

## 启动器与官方 Web（3.3）

- Node 24.22.3，`DSH_TEST_OFFICIAL_RUNTIME` 指向独立安装的 0.3.0-rc.1。每次使用新的临时 DSH_HOME 和随机回环端口。最小配置加载 WebServer、credentials-local、client-connection、host-authentication-token 与 noPet。完整配置加载官方 base、web-app 和 noPet。遍历完整配置的 Loader 与预设声明，收集去重后的 239 个官方模块。standard、chat、ptc、minimal、cordis 均可读取。旧版 `livePresetMounts` 已移除，改用 `compositionInventory()` 对照 `inspectCompositions()`，多个保留版本时拒绝签发。
- `node --test tests/launcher-{no-pet.official,no-pet-profile.test,pet-stop.test,lifecycle.test}.mjs` 共 93/93。0.3 每次 token 认证结束会释放临时 Peer，曾导致握手成功但下一次请求票据已失效。只排除 token 插件的临时子作用域后，真实 303 换取 Cookie、prepare、status 和 resume 通过。完整配置的 launcher stop 记录一次模拟 SIGTERM，不向真实进程发信号。拒绝错误来源、凭据、身份、聚合读取异常、未知模块和动态装载。按现行 launcher-host-lifecycle 规范区分缺凭据告警跳过排空与已有凭据握手失败拒绝停止。真实独立进程停止另由 4.2 验收。

## Magpie Connector 单包（3.4）

- 2026-12-14 复核 [PR #21](https://github.com/prgrmrwy/dsh-magpie-connector/pull/21) 仍为 `440e3ab`，父提交 `7a006a5` 为 0.7.7。PR 和本地运行时源码相同。沿用其宿主范围和 `INVALID_TOOL_ARGUMENTS` 重试预期。按本仓约定保留 0.8.0、Node 与 React 19 要求、Cordis 开发范围及六个 DSH peer 的补充范围。
- 本地用 `dsh-api-settings-controller` 的 `ModelController.catalog()` 替换旧 Session 接口。PR 自建的测试目录只调用 `listModels`，无法观察 `resolveModelInfo` 返回的推理选项或抛出的异常。使用官方投影验证可见模型的 low/high 档位与默认 high，单个归属方解析失败后仅该组退出目录及可路由列表，其余组仍可用。
- 按用户要求先做单包验证。Node 24.22.3、DSH 0.3.0-rc.1、模拟网关，`npm -w packages/dsh-magpie-connector run typecheck`、`build`、`test` 均通过，93 个文件 670/670。未更改上游或发布。
- 启动器通过后，以两个全新 HOME 各启动一次官方 base、web-app 与唯一的本地 Connector 0.8.0。独立随机回环端口，使用 Node TCP 与浏览器应用层出站限制、合成凭据和本地模拟网关，关闭模型自动命名。两轮设置接口匿名 401、认证 200。客户端和设置入口各一份，官方选择器显示 Codex、Claude、Routing 三组。隐藏同组一个模型并刷新后仍不可见，其他组保留。可选 low/high，默认 high。每轮只收到一次流式 Chat Completions 请求，模型和 high 与选择器一致，HTTP 200，页面显示预期回复，进程退出码 0。首次探针要求整条用户消息与标记全等，误拒带上下文的请求。改为检查用户内容中唯一合成标记后两次通过，未改产品。这里验证的是本地模拟网关，不涉及真实账户与计费。

## AUTO 路由与组合（3.5）

- Node 24.22.3、DSH 0.3.0-rc.1、AUTO 0.8.0。工作区 `typecheck`、`build` 通过，构建仍有 tsdown 的 external、CommonJS 提示。补齐冷父打开与读取失败后，`npm -w packages/dsh-auto-model-routing test` 37 个文件 343/343 通过。新建 Team 成员和普通 fresh 子会话都经 `subagent`，不再绑定旧工具名。历史记录仍可读。`subagent_fork` 不开新绑定。0.3 的空 seed 与普通创建等价，测试改用真实恢复和显式分叉切点。
- 实测主会话首步需同步官方选择和本步选择。子路由按 `allowedRoutes()` 读取实时许可，目录加载期间撤权生效。已有记录在每次请求及重试前核对目录、实时授权、上限及历史父快照。冷态直接父许可允许时原路由到达适配器，拒绝、无法打开、无法读取时无新增模型请求，原记录及绑定标记不变。
- 官方 base、web-app 加载 Magpie 0.8.0、AUTO 0.8.0，每个客户端一个入口。全新独立 HOME，随机回环端口，合成模型网关与本地模拟判断服务。设置页保存并刷新后保留 2500 ms，连接测试成功。MANUAL 首轮 high 无判断，切 AUTO 后同一 `codex/gpt-6.1-sol` 在首步按 lower 发送 low，面板显示 applied。切回 MANUAL 后继续使用 low，不再触发判断。三轮回复均可见，Host 正常退出。验证限于本地服务。

- 扩展 Web 验证中，切到不支持的模型锁定 MANUAL，切回后解锁且保持 MANUAL。官方 `subagent` 首请求实际从 `codex/gpt-6.1-sol` 路由到同 provider 的 `codex/gpt-6-luna`、high，记录与网关一致。原 `state` 在请求进行中和响应后均返回 404。0.3 普通解析对两者返回 `session/agent-busy`，修复后只在此错误下通过官方可见会话列表确认精确 ID 与子会话来源，浏览器两次均收到 200 及 `{applicable:false}`。旧版缺同项实测，无法判定问题的引入版本。另测 `childRouting`，修前查询父会话和不存在的 ID 均得到 200 `unsupported`。改为先核验官方列表中可见的子会话，再读决策。重建后用同一 Web 探针复验，父会话和未知 ID 均为 404，真实子会话在请求中和响应后均返回 200 `applied`，含 `scopeNote` 且 `actual` 与网关一致。包内 345 项测试通过，HTTP 和 RPC 另覆盖权限拒绝、旧记录残留、列表读取失败以及可见但未绑定的子会话。

## Collab 单包与官方组合（3.6）

- Node 24.22.3、DSH 0.3.0-rc.1。`DSH_COLLAB_DEPENDENCY_ROOT` 指向隔离的官方 CLI 安装目录。在 `packages/dsh-collab` 运行 `npm run typecheck`、`npm run build`、`npm test`（191 项单测、2 项制品测试）、`npm run test:components`（组件 6 项、控制器 20 项）及 `node test/official-composition.mjs` 均通过。首次把临时根放进 ESM 工作树时，无扩展名的模拟安装器被当作 ESM。独立系统临时目录复验通过，测试为该临时根显式设置了 CommonJS。
- 真实控制器验证普通分叉使用自己的 ID、绑定正确的托管子可以调用。side 冷邀请与实时调用均被拒，拒绝路径核对模型调用增量和台账字节。最终守卫重验对象、父与根，缺少绑定父的旧地址声明不再能授权。当前 Pet adapter 不走托管调用者路径。Linux shell 报告 `partial`，实际只读写入被拒，文件不变，未据此推断全部沙箱能力。
- 官方 CLI 在独立配置加载本地 Collab 与所需服务，正常 SIGTERM 后重启复验，服务 ID、收据与台账保持，锁已释放。0.2.0-rc.2 外部 Host 的预算超时和 SIGKILL 证据仅作历史参考，本轮未重测这两种异常退出。

- 追加历史邀请重放验证。旧邀请尚未加入时，重启后重放相同 cmdId，修前冷、热 side 均会自动加入。共享自动加入入口改为重验普通会话资格并将守卫传到提交边界。修后两者均返回原邀请收据、`autoJoined:false`，台账字节不变。冷、热普通分叉只补写一次加入。最终 195 项单测、2 项制品、6 项组件、20 项控制器测试和官方 CLI 重启验证通过。

## Memex 离线评估（3.6）

- Node 24.22.3，Memex 0.5.0。工作区类型检查和构建通过。`npm exec -w packages/dsh-memex -- vitest run --exclude '**/eval-connection-live.test.ts'` 通过 138 个文件 945 项，避开日常 Host。设 `$P` 为隔离验证目录，`MEMEX_TEST_HOST_PACKAGE="$P/bare/node_modules/@deepseek-ai/dsh/package.json" npm exec -w packages/dsh-memex -- vitest run test/eval-{production,connection}-runtime.test.ts` 使用独立官方 0.3.0-rc.1 依赖图，2/2 通过。
- 生产评估离线执行 6 个顶层条件、8 回合、12 个裁判，覆盖退役后采集失败的同 Host 续跑。JSONL 核对提供者实现、版本、格式与物理文件。专用父关闭 Team，裁判核对直接父、树根、启动来源、实际消息和实例释放。缺少委派描述符的反例模拟 side 形态。`continuable` 记录仍可持久化，未证明外部操作者无法另行冷唤醒。认证测试采用官方 `webserver/authorize` 和 Peer，cookie 验证器为模拟实现，不覆盖真实签发流程。

## Pet 存储与 Locus 队列（3.7）

- Node 24.22.3，工作区官方 0.3.0-rc.1 组件。`npm exec -w packages/dsh-pet -- vitest run test/{session-title-projection,pet-storage-backend,sqlite-composition}.test.ts` 通过 28 项。独立读写上下文复用 SQLite 检查点和 zstd JSONL。只查 `title`，当前格式、模拟的较低格式和已知空标题均无正文解码。生命周期不符与更高格式各只读一次正文，使用 `projectionMode: 'none'`，所有路径均未唤醒会话。
- `npm exec -w packages/dsh-pet -- vitest run test/locus-{official-queue-turn,child-preset-runtime,access-mode,capacity,child-context,child-contract,child,first-image-fallback,lazy-child,settlement-notify,turn-observer}.test.ts` 通过 167 项。官方队列用模拟模型、空预设和手动发布的首条 Delivery，经过真实 Pet 创建端口、认领和持久绑定。父消息续进 A，已受理的 B 在 A 运行期间未认领，下一轮才以 `user` 认领，UUID 与官方回执、持久记录相同。独立预设测试核对冷恢复和忙时排队的请求 `requestId` 与认领 `rpcId`，旧创建句柄不能释放冷恢复对象，定向释放不影响兄弟。

- 补测已提交创建预留后释放失败、插入与来源冲突、已入队未认领的图片拒绝。前者保留恢复债务及原 ID，后两者不允许按预投递失败重试。`DSH_PET_QA_OFFICIAL_PACKAGE="$P/bare/node_modules/@deepseek-ai/dsh/package.json" npm exec -w packages/dsh-pet -- vitest run test/qa- test/locus-{lazy-child,child,first-image-fallback,child-preset-runtime,official-queue-turn}.test.ts` 15 文件 200 项通过，含 130 项 QA。官方 fork 与模拟模型经独立 Context 重开 JSONL，冷追问和忙时追加分别在第 2、3 轮认领，第 3 轮取消后冷读为 `aborted`。覆盖重启后新提交的请求，未证明重启前在途反馈可恢复。旧 QA 未接回生产入口，默认问答群仍走 Locus。
- 全量 Locus 首轮 44 项失败，补齐测试宿主的 `ctx.get`、精确对象和持久头后，Collab 相关 40 项消除。修复首投边界前复跑为 1763 通过、24 跳过、4 失败。剩余 4 项在 `locus-host-wiring.test.ts`，连同 `tsc --noEmit` 的 6 处旧认证接口错误由 3.9 复验，尚未证明受控停机 HTTP 可用。

## 工作树与 Pet 工具隔离（3.8）

- Node 24.22.3，`DSH_TEST_OFFICIAL_RUNTIME="$P/bare" npm exec -w packages/worktree-session -- vitest run test/tool-dispatch.integration.test.ts test/guard.test.ts test/agent-loop-context.test.ts --reporter=verbose` 通过 28/28。新建临时 Git 仓库及工作树，写入并恢复绑定，再用 `rememberBind` 安装策略，通过官方原生 `tools.execute` 调用。内部绝对路径新增和移动成功；越界源、删除、移动目标、软链接和相对路径均拒绝，比较两侧 Git 状态、差异、工作树列表和分支未见变化。实际 cwd 切换后仍拒绝相对补丁及主仓读取。未绑定会话可进入和退出工作树，绑定会话被拒且 cwd 和事件不变。官方只读沙箱拒绝内部更新，原文件内容保持不变且可读。未设置上述变量的工作区图仅执行新增 5 项中的 3 项，跳过实验工作树工具和只读后端两项。

- `npm exec -w packages/dsh-pet -- vitest run test/locus-{project-read-guard,project-read-cwd,context}.test.ts` 通过 52/52。官方 `read` 证明切换目录后相对读取以实际工作目录为准，执行前再次检查。工具内部发生目录失效回退时，私有文件未产生 `fs/observed`。其余三种工具在这组测试用替身记录是否进入执行体。
- 另在独立官方 0.3.0-rc.1 装配 `subprocess-local`、`tool-fs-search`（`sampleOverCapGlobResults: false`）与当前项目守卫。创建私有、项目和项目外三个目录，各放同名文件，项目内另建指向外部的链接。经 `tools.execute` 调用真实 `glob` 和 `grep`，三个工作目录分别省略路径、指定项目绝对路径、指定越界链接，18/18 符合预期。只有在项目内才允许省略路径，明确的项目绝对路径始终可读，链接始终拒绝。未覆盖远端执行或真实图片解码。

- `DSH_PET_TOOLS_OFFICIAL_PACKAGE="$P/bare/node_modules/@deepseek-ai/dsh/package.json" npm exec -w packages/dsh-pet -- vitest run test/locus-{preset,child-preset-runtime,composition,project-read-guard,project-read-cwd}.test.ts` 通过 66/66。`locus-base` 与 `dsh-pet-executor` 明确关闭 `applyPatch`，`locus-child` 的 `edit: false` 也使它关闭。官方控制插件使用模拟子会话服务，核对执行器保留 `interrupt_agent`、按 `agent` 名称解析并对目标中止，以及配置关闭时工具消失。
- `npm exec -w packages/dsh-pet -- vitest run test/locus-host-wiring.test.ts -t 'blank session|PTC|locked main|Agent Team|持久绑定读取'` 选中 6 项全过，其余 13 项未选。原生执行拒绝后挂的越权自有工具。模拟空会话预设选择事件，同一作用域切出执行器时解除补丁限制，切回时恢复。官方 PTC 注册表与模拟程序运行器驱动嵌套调用，执行器的自有补丁被拒、执行体零次，允许的读取探针成功。Locus 拒绝 `run_code` 入口。未执行任意用户程序。3.9 仍需复验停机 HTTP 与鉴权类型。

## Web 准入和受控停机（3.9）

- Node 24.22.3，两个包的 `npm -w packages/<包名> run typecheck` 通过。`DSHLS_RUNTIME_DIR="$P/bare/node_modules/@deepseek-ai/dsh" npm -w packages/dsh-host-browsing test` 最终通过 154/154，包括认证服务异常时 HTTP 和 WS 返回 503、零上游访问。相同环境指定 `DSHLS_CHROME` 指向限制外联的本地 Chromium，`npm exec -w packages/dsh-host-browsing -- vitest run --config vitest.browser.config.ts` 18 文件 60/60。
- 在新临时 HOME 和独立 Web profile 加载官方 0.3.0-rc.1 base、web-app、本地 dsh-host-browsing 0.2.0 与 dsh-pet 0.3.0。通过官方入口登录 Chromium，索引 200 且历史守卫仅一份，实际注册并激活 SW，iframe 能显示回环上游标记。用匿名、带 Cookie 跨源、带 Cookie 同源缺 Sec-Fetch-Site、带 Cookie 同源且带该头依次请求，SW 脚本和代理各为 401/403/403/200，上游只收到一次探针请求。Pet 状态对应 401/403/200/200。WS 初版补声明 `connection.authentication` 后握手通过，但复审发现匿名路由在处理器内调用 `admit` 会错过官方 Token 的升级登记。新回归先复现撤销后既有连接未断，再改为 `auth: required` 并监听宿主传入的 Peer，移除手动准入及额外注入。Device Hub 用替身捕获官方 Token 的撤销 provider，实际签发、撤销账本和 Peer 均由官方插件执行。收到上游消息后撤销，两端在 1 秒内关闭，旧 Cookie 重试 401 且未再触达上游，重新登录后同一路由 101。重新构建并复跑 Chromium 与联合临时 Web，匿名、跨源、合法请求为 401/403/101，只有合法连接到达上游并收到回传标记。网络限制为应用层，未做网络命名空间隔离。
- 同轮以真实启动器 `probePort` 核对自建临时进程 PID，`verifyStopProtocol` 确认 active，`preparePetStop` 完成后执行 `beforeSignal`、`resume` 再确认 active。空闲 Host 随后 SIGTERM 退出 0，私有描述已移除。除官方 `dsh web` 登录入口行外，本轮捕获的进程输出未回显入口令牌或浏览器认证 Cookie。未连接真实业务渠道。此项覆盖空闲进程，忙碌时的冻结、终止和恢复另由 Host 接线测试覆盖。

- 启用 `DSH_TEST_OFFICIAL_RUNTIME="$P/bare"`、`DSH_PET_TOOLS_OFFICIAL_PACKAGE` 和 `DSH_PET_QA_OFFICIAL_PACKAGE`（后二者指向该安装的 `@deepseek-ai/dsh/package.json`），运行 `npm exec -w packages/dsh-pet -- vitest run --maxWorkers=4`。恢复测试夹具更新为 `listDescendants`、`rootOf` 和队列 `prompt`。首次全量断言通过但 React 调度器在 jsdom 释放后仍有 6 个未捕获异常，补测试根卸载和调度收尾后复跑，3647 通过、27 跳过、退出 0，包含 `loader-composition` 47/47 和 `locus-host-wiring` 19/19。模拟热重载仍会触发重复 `createRoot` 警告。
- 复审后统一从 URL 对象取得停机入口的 `origin` 和 `host`，避免端口 80 与 Node 默认 Host 不一致。重新构建 Pet 并带官方认证运行 `locus-{stop-descriptor,stop-launcher-contract,stop-preparation,host-wiring}.test.ts`，45/45。80 与 34567 均验证生成和落盘，未实际监听 80。

## 远端插件分组验证（3.10，初轮）

- 下载清单锁定的 9 个启用远端包。subscriptions、better-sidebar、btw、image-gen 对清单 SHA-512，cockpit-bridge 对清单备注的发布物 SHA-256，其余 4 个对 npm 同版本 `dist.integrity`，逐包确认包名和版本。临时目录 `npm install --ignore-scripts --legacy-peer-deps` 只准备测试材料，不据此认定 peer 兼容或完整部署可用。
- 全新临时 Web profile，官方 0.3.0-rc.1 base 和 web-app，加 `@tt-a1i/archify-dsh@1.0.0` 原始 bundle 与 `@dietrichgebert/ponytail@5.3.2` 的仓库 `patches/ponytail-skills.yml`。宿主就绪后取 `ctx.skills.snapshot`，目录 complete，Archify 一项和 Ponytail 六项各可见一次。逐个 `ctx.skills.get`，核对 provider、解析后的实际 SKILL.md 路径与正文，7/7 匹配。另用包内 `web-app.architecture.json` 示例副本，设 `meta.output` 为 `out.html`，关闭更新检查并指定限制外联的 Chromium，`node bin/archify.mjs finalize architecture candidate.json out.html --quality showcase --json` 返回 pass 并生成 HTML。
- 同一组合新建 profile 再加 `dsh-opencode-session-header@0.1.0`，七项技能复验一致。通过官方 `llm/stream` waterfall 输入并发合成会话，在模拟 fetch 终点检查 `x-opencode-session`。`opencode.ai` 和 `api.opencode.ai` 各自携带正确 ID，`notopencode.ai` 和 `opencode.ai.invalid` 不带，运行时关闭后不带，重新开启后带新会话 ID，全部保留对照请求头。未请求外部服务。两轮宿主均退出 0。

- `dsh-plugin-subscriptions@0.9.12` 单独装入官方 Web 临时 profile，使用官方安装的 DSH 依赖与包声明的 undici。Chromium 设置中 Subscriptions 入口唯一，打开后 Codex 可见。`subscriptions-auth.status` 匿名 401、认证 200，列出 codex、claude、grok、copilot、antigravity。同轮用一个临时模拟 Codex 账号和进程内模拟模型目录，真实 `setProviderSettings` 写入及清空 `visibleModels` 后，通过受保护的测试路由调用 `ctx.llm.listModels('codex')`，核对两个模拟 ID 依次可见 2、1、2 项。`logout` 返回 200，账号数从 1 降至 0，Host 退出 0。未执行真实 OAuth、付费调用或额度查询。该组未加 sandbox shim，工具参数和历史配对另测。

- `dsh-better-sidebar@0.34.1` 单包接入官方 Web。匿名 401，认证后 settings.get、fs.trees、fs.read 均 200。loader 一行，首开和刷新后各一个 boot entry、一次组合脚本 200、一个侧栏根与面板宿主，实际 React DOM 19.3.1，发布包 peer 仍为 `^18.2.0`。两轮都从底部工作台依次打开 Alpha、Beta、Alpha，核对原生右栏内容和标签切换，工作台可关闭重开。刷新后重选合成工作区，未验草稿恢复。初轮 strace 记录 6 次非回环 IPv6 调用，4 次 ENETUNREACH，2 次结果未确认。保留 Node 和浏览器守卫，追加 seccomp 禁 IPv6、IPv4 UDP 与原始套接字后复跑，仅观察到同一临时回环端口的 20 次 inet 调用，未执行飞书或安装命令，Host 退出 0。未测登录、资料面板与服务发现。
- `dsh-width-tiers@2.0.1` 在官方 0.3 Web 点击中等、宽、超宽、全宽后，偏好已保存，但只写了父节点，不继承的 `--dsh-chat-user-width` 未到达正文容器，四档即时解析均为 880px，输入区 912px。换用核验过 npm SHA-512 的 2.0.4，原环境同一组断言得到 1120、1280、1400、1592px，输入区随之变化，恢复标准档 880px。全宽和宽档刷新后保留，三次加载入口和选择器均唯一。Escape 关闭菜单并回焦，隐藏时没有残留的菜单角色，Ctrl+/ 打开官方快捷键页，Escape 可关闭。两版 Host 入口、bundle patch 哈希一致，2.0.4 客户端声明改为 layout 和 locale，仍通过 `ctx.slots.inject` 挂载 shell.overlay。已更新清单 pin 和结构化摘要。

- `@michengai/dsh-btw@1.4.7` 与 subscriptions 同装，浏览器两个入口各一。回环 Messages SSE 下空闲和主请求未结束时各收到一个旁问气泡，服务端记录忙时请求重叠。刷新后两个主回复仍在，页面正文未出现旁问或其回复标识。正常命令完成时未触发恢复轮询。另取页面实际生成的任务 ID 和当前会话 ID 直查恢复接口，匿名 401，认证匹配 200 有结果，换会话 200 无答案标识。此轮和下述桥接副本对照中，额外套接字限制使 Chromium 报告离线，测试页模拟 `navigator.onLine=true`，保留网络限制与本地替身。
- `dsh-image-gen@0.12.6` 独立 Web profile 的已安装插件详情只有一张设置卡，初始 16 个控件，展开 OpenAI 兼容设置后 25 个，默认提供方未变。保存到工作区 true → false → true 分别刷新读回，合成渠道重载后端点和模型一致，密钥框为空。三个图像工具各声明一次，`generate_image` 真实触发一次本地 `POST /v1/images/generations`，模拟模型、凭据和提示匹配，第二步模型收到一致的 PNG 字节，页面显示图片及完成回复。另一次额外本地 POST 被替身以 400 拒绝，未验证真实计费渠道。设置可用，保留启用，未发上游问题。
- **未通过** `dsh-cockpit-bridge@0.6.5`。官方 UI 独立状态源看到合成会话 running → 完成未读，驾驶舱替身收到 0 条 `status-snapshot`。带和不带两个 shim 均复现。全量 12 项通过、1 项失败。通过项含加载、握手、设置图标和只读转发列表、真实提问与合成审批的发布清除、断连期间切换会话与恢复后两条确认，以及 Worktree 生成 Remote-SSH URI 和 Memex 转发复用、就绪、地址变化、本机回退与释放。未连真实驾驶舱、SSH 或执行审批。
- 同一受限浏览器条件下重跑最小对照，原版仍为 0 条。只在临时客户端副本的 `inject` 加入 `uiSession.sessionStatus`，收到 3 条快照，包括同一会话的运行和完成未读。带两个 shim 复跑，断连后首次失败的是状态请求，恢复后两条会话确认到达且快照已清除该会话未读，13 项通过。原版与副本客户端 SHA-256 前缀分别为 `aa8f0ea0bcd7`、`c3304099d751`。上游 `dsh-cockpit-bridge-v0.6.5` 标签的 `packages/dsh-cockpit-bridge/src/client/index.ts` 第 65 行仅声明 sessions 和 uiSession。单行补丁仅做标签源码应用检查及上述产物副本实验，未发布、未用于清单。须取得可固定的兼容发布物并复验，当时 3.10 未完成。

## 搜索、推荐和拒答（3.11）

- `web-search-provider` 通过 `mergeConfig` 只接管 `web.searchProvider`。裸官方 Web 组合的 `--dump-config` 只有 `fetchProvider: http`，直接加只带搜索字段的覆盖行会丢掉该值。首次创建行时补齐抓取默认值，所得配置只含一条 `web`，搜索为 `deepseek-search-api`，抓取为 `http`。已有配置即使缺抓取键也保留原状。`node --test tests/legacy-settings-ownership.test.mjs tests/sync-patch-transaction.test.mjs` 26/26，真实同步覆盖首次、重复无变化、用户改抓取、已有自选搜索和撤下恢复，账本未认领抓取键。
- 官方 `WebRuntime` 和 `deepseekAuth` 配合 API 搜索 provider，另注册可用的 Messages 替身计数。模拟凭据与 fetch，未设 `searchApiKeyEnv` 或 `searchBaseURL`，传入 API Key、账号与 Magpie 路由标识，分别测试两种凭据的四种有无组合。12/12 符合上文矩阵，8 次搜索只发往对应凭据部署源的 `/v1/tools/search`，4 次不可用均为 `WEB_PROVIDER_CREDENTIAL_MISSING` 并提示 Models 页面和 `DEEPSEEK_API_KEY`，零 Messages 尝试。未发真实计费请求。
- 官方 Web 初始组合各有一组 Host 与客户端的 action cards、creation recommendations 和 plugin recommendations。合成普通会话请求中可见 `official-plugins` 与 `personalized-pages`，新 profile 设 `action-cards.config.enabled: false` 后两者均不再出现，清单不改变推荐默认。两轮回环 SSE 返回 `stop_reason: refusal`，浏览器可见拒答提示，压缩 JSONL 的 `assistant/attempt` 和 `turn/end` 均记录 `CONTENT_REFUSED`。本地包 TypeScript 未找到按旧 `MALFORMED_RESPONSE` 分类的分支。

- 仅挂官方 base、web-app、本地时钟和会话徽标，独立 HOME 启停 `connection-webserver`。两组 `connection` 各一行，`trustedHosts` 均取自 `ctx.webStartup.trustedHosts`。有补丁时 `inject` 多 `webServer`，时钟 RPC 按匿名、无关 Cookie、认证跨源、认证错误 Host、认证同源顺序为 401/401/403/403/200，验证成功封套。无补丁为 405/405/403/403/405。两组索引登录均 401/303/200，官方 `remote.mux` 均 401/403/403/101，均无法代替定制 RPC 验收。保留补丁。
- 同轮 `fs-observation-policy` 唯一启用，未读编辑与读后被外部修改再编辑分别记录 `FS_NOT_OBSERVED`、`FS_STALE_VERSION`，文件均未被覆盖，重读后编辑成功。官方运行体同步测试 2/2，覆盖禁用恢复及幂等。心跳只覆盖一个 gateway，实测两次 ping 相隔约 5 秒，不回 pong 再过约 5 秒关闭，回 pong 对照仍连通。`session-id-copy` 加载行、浏览器入口与脚本各一，空白会话无徽标，A → B → A 均恰一枚六字符徽标，点击后剪贴板为当前完整 ID，无跳转，提示消失。浏览器模拟在线，使用回环模型，两个 Host 均退出 0。

- 保留 `subscriptions-sandbox-shim`，仅适用于全访问且免审批的部署。旧实现虽标记已包装 `adapter.stream`，但官方 0.3 走 `prepareCall` 返回的流，实装 subscriptions 0.9.12 的启用组和停用组均泄出升级字段。改包准备好的请求后，官方 BlockAssembler 与生命周期等测试 36/36。两个新 Web Host 分别开关补丁，模拟账号和 Responses 传输，均零出站 socket 尝试、退出 0。启用后 Codex、Grok 均不再收到两个升级属性，执行参数保留命令和描述，损坏 JSON 仍报 `INVALID_ARGS`。关闭后全访问下完整同级和较窄请求仍能执行，但单独传较窄目标报 `SANDBOX_ESCALATION_INVALID_ARGUMENT`，启用后该样本执行成功。受限模式按部署约束只在关闭组验证，申请更宽权限触发审批，拒绝后未执行。
- 冷恢复后启用组持久化参数和再次发出的历史均无升级字段，真实工具调用与结果保留。另构造含中断通知、孤立助手调用、孤立结果和两种合法配对的历史，两组均保留通知文本和合法配对。关闭组的 Codex 会给两条无结果调用补未知结果，启用组在序列化前剔除孤立项。此项为构造历史对照，未连接真实订阅账号。

## 根套件和分包回归（4.1）

- 隔离 Node 24.22.3 下按各包声明运行 typecheck、build、test，18 包 52 项均有通过结果。首轮 Sidebar 图标缺 sessionData，OpenSpec 测试引用了干净 HOME 没有的 anvil。补齐真实投影前置服务、使用内置 schema 后，空 HOME 分别通过 72 和 162 项。`npm ls --all`、本地 peer 13 项及 `npm run check:artifacts` 通过。订阅 shim 指定官方 LLM 入口，36 项全过。Memex 离线 945 项，不运行会访问真实服务的 live 套件。
- 默认分包测试中 Worktree 2 项、Host 浏览 1 项及 Pet preset 1 项另用官方依赖图补跑，所在文件分别 5/5、6/6、11/11。Pet 另有 27 项跳过，包括缺少 ffmpeg/ffprobe 的 23 项视频测试、绑定 0.1.2 特定构建的 3 项和依赖旧 compat Inbox 导出的 1 项。这些用例未计为通过。
- 首次根套件失败 10 项。同步夹具版本与本地包对齐，恢复二次无变化。noPet 夹具改用 Cordis 根及入口 URL 事件，图标加载真实 slots 并等 React 收尾，示例 pin、搜索索引和三条超长说明同步更新。Linux 重跑 812 通过、2 跳过。Windows 清理夹具只做语法检查，未验证 Windows ACL。
- 两项默认跳过的 MCP 接线原先仍使用旧注册表和执行参数。设置 `DSH_TEST_OFFICIAL_RUNTIME` 为官方 0.3.0-rc.1 独立安装根，验证真实 stdio 返回约束、批量调用中单一结果 ID、结构化内容和仅卸载 bridge 后工具消失。指向缺包目录两项均失败、无跳过。带完整图执行 `npm test`，814/814，无跳过。

## 隔离构建与分组诊断（4.2，初轮）

- 旧托管预览目录直接升至 0.3.0-rc.1，完整清单四轮变化数为 31、1、0、0。第二轮仅 Memex 的 5 个独立评测文件又共享了硬链接。真实离线 pnpm 11.24.0 + sync 控制实验中，后装 peer 升级能够重建共享 inode，普通无关 add 未复现。原日志缺少逐笔 inode 采样，无法断定具体是哪一笔。`fb425dc7` 在所有包事务完成后、记录成功哈希前统一拆开共享链接。新增用例先复现 nlink 为 2，修正后相关文件 6/6，含官方 MCP 的根测试 815/815，产物检查通过。
- 在独立 Git 目录使用与 `fb425dc7` 逐字一致的清单和同步脚本、隔离构建依赖缓存、空 HOME 与新 profile 运行两次 `./bin/dsh build`，命令级 `pnpm_config_ignore_scripts=true`。首次 71 项变化，复建无变化，两轮均核对 5 个部署文件与源字节相同且 nlink 均为 1。复用另一份测试 HOME 时曾因 anvil 已被管理而拒绝覆盖，已分离数据根。未验证空缓存及默认脚本策略。
- 仅诊断副本关闭 Cockpit bridge 及两项 shim。用 `--profile web --dump-config`、profile bundles 和 Web 启动批次交叉核对三项均缺席。未调用会引入真实账号与共享记忆库的预览 hook。临时启动器显式绑定 127.0.0.1，Host 与合成网关分别用 3246 和 3247。Landlock 限制 TCP 目标端口，叠加 Node 回环限制、套接字过滤和 Chromium 同源限制，关闭 Service Worker 并模拟在线。首轮端口就绪早于 Pet 凭据发布，按无凭据路径停止。随后等待凭据再开始交互，核对进程身份后停止，端口空闲、凭据消失。
- 订阅 0.9.12 下，匿名根页、Pet、Magpie、AUTO 均 401。认证文档和 Pet 返回 200，侧栏开合、宽度 1280px、五项设置入口通过。新会话通过 Magpie 向合成网关发出 `codex/gpt-6.1-sol` high 流式请求，回复可见。初版网关拒绝额外标题请求，补齐后标题 low 与正文均 200。同时捕获 `conversation.composer.dock` 渲染异常，订阅用量组件仍调用已移除的 `useAnchoredPosition`。仅检查设置和启动批次会漏掉该错误。该组合未通过，不可替代完整预览。

### 订阅候选 0.11.1 的隔离复测（3.10、3.11、4.2）

- 0.9.13 仍调用旧定位 hook，0.9.14 至 0.10.0 的 DSH peer 范围不含目标预发布。0.11.0 和 0.11.1 均声明 `>=0.3.0-0`，开发依赖使用 0.3.0-rc.1。候选 `gitHead` 为 `6e92575788d6341b359735d35bc9679ebf593514`，npm 归档实算 `sha512-K1q08K5F+S58WmmAW3VZHBA09he/BTz48pBcSip6efA/bGmURxA5OU8awLw8XH4vjoXJ5PZvE4YwFpHFRM53Ww==`。两版 249 个文件中 244 个相同，客户端相同。唯一直接运行依赖仍为 undici 7，无 `preinstall`、`install`、`postinstall`，保留 `prepare` 和 `prepublishOnly`。真实 Copilot adapter 与官方图片卸载钩子在内存传输上通过 24 项对照。两个协议遇到三图 413 时，旧版可能一次卸空，新版保留最新图再试。单图仍失败才退到纯文本，无图 413 在默认策略下终止。
- 相比 0.9.12，新增 Google AI Ultra、Kimi、GLM、Qwen，移除 Antigravity。涉及 Google DPoP 私钥、自定义服务地址收到凭据和请求体、Kimi 收到主机名、系统信息及稳定标识、GLM 和 Qwen 密钥及控制台凭据。保留 Claude Code 凭据读取和刷新写回。`providers` 仅限制适配器注册，无法关闭新登录和保存密钥入口。插件可读取已有会话统计用量。未配置的六路在合成 Codex、Claude 试验期间未观察到出站尝试。未做真实 OAuth、额度查询或付费请求。
- **真实数据切换前必须核对旧路由并确认新增信任范围。** 在 0.3 上依次启动旧、新、旧三份订阅 Host。旧合成 Codex 两账号与 Claude 一账号、默认账号及模型过滤保留。新版本启动时 auth 和 settings 字节未变，但写 Codex 设置会丢弃 Antigravity 设置。另用两个发布包的真实存储模块验证，写 Codex 会话会丢弃 Antigravity 凭据。若只有旧 `plugins/router/auth.json`，新版默认首次读取就会写入 `plugins/subscriptions/auth.json` 并删除旧文件。用独立合成副本实测只留下 Codex，未保留 Antigravity。设置解析还会过滤该路由的工具历史。受跟踪清单暂留旧 pin，仅在临时副本验证候选。无法排除旧条目、尚未确认移除影响或新增信任范围时暂停迁移，禁止对原数据试跑。停写后私有备份整个订阅目录、旧 router 目录及外部凭据库，包含设置、工具历史和用量，校验权限和摘要。回退前另存新增数据，恢复原快照与匹配版本。合成目录恢复后文件 0600、原字节一致、旧版读回旧条目。已轮换的外部令牌可能需要重新授权。
- 用量历史记录账号标识和额度窗口，未见合成凭据或原始响应标记。umask 022 下文件 0600，子目录 0755，测试中有 0700 私有祖先。`accountUsage` 和 `clearUsageHistory` 匿名 401，带 cookie 异源 403。认证读取未知账号回落默认。清理须显式布尔确认，按 provider 清理会删除其全部账号历史，即使传入单个账号。清 Codex 未影响 Claude。读清期间未出网且未改认证及设置。
- 诊断副本只更新订阅后构建 2→0，已安装 Host 和客户端与归档字节一致，仅一个 bundle。分组 19 项通过，无 slot 崩溃。显式断言 high 正文和 low 标题的两笔流式 POST 均 200，停止后端口空闲且凭据消失。独立页面新增同名侧栏入口，设置弹窗内仍一项。模拟 Codex 目录过滤 2→1→2，登出 1→0。btw 空闲及忙时气泡、请求重叠和刷新隔离通过。
- 两个 provider 分别运行真实 `prepareCall` 和冷热恢复，开关 shim 共四个 Web Host，均退出 0。与 0.9.12 一样，关闭时单独传较窄权限仍报错，受限模式审批被拒后未执行。构造的孤立历史在关闭组由 Codex 补未知结果，Grok 仍发出未配对调用与孤立结果。启用组经官方 `ctx.llm.stream` / `prepareCall` 仅保留两对合法调用、结果及通知。直调 `adapter.stream` 的负对照与关闭组一致，绕过该 shim。保留 shim 和原部署限制。
- Chromium 156 实测输入区用量徽标唯一，双账号浮层可点击开关和 Escape 关闭。设置切换默认账号后星标和存储已更新，但 8 秒后徽标仍显示原账号额度，重新打开浮层才更新。切换 Codex 模型后，模型、默认账号、紧凑样式和显隐设置均可跨刷新保留。切到 DeepSeek 徽标隐藏，切回 Codex 恢复。未捕获 slot 或页面异常。

- 在独立合成副本的用量面板选择清除 Codex，确认框显示 “Clear Codex usage history?”、“Stored usage windows of 2 account(s)” 和 “This cannot be undone.”。数量与有历史的两个账号吻合，文案未明说涵盖该 provider 的所有账号。取消时零清除请求，历史和认证文件字节不变。再次确认仅发一笔指定 Codex、不含账号字段的请求，返回 200。两个 Codex 账号的历史均清除，Claude 历史和认证文件逐字节不变。浏览器关闭，Host 正常退出。

### Connector 独立发布与完整组合诊断（2026-12-15）

- 旧主线 `2be1305c` 模拟回流后 `npm ci --dry-run` 失败，运行契约从 14/14 降至 12/14。经用户批准，[主仓暂停 Connector 的三个自动步骤](https://github.com/prgrmrwy/ohmydsh/commit/4ccb20a0e0d502d0f70ab154f59fa84a81eb7f9e)，其余六个镜像不变。暂缓期间不要重跑旧同步或手动触发主仓该包的 Release package。合入 0.3 时须先协调独立库已发布历史、保留本地官方模型目录测试，再显式恢复三项条件所暂停的步骤。保留已发布标签。
- [PR #21](https://github.com/prgrmrwy/dsh-magpie-connector/pull/21) 合并为 `d8e624a0`，文件树与独立验证一致。按用户选择，在独立库仅修改版本与变更日志，`ff05537b` 的 [v0.8.0](https://github.com/prgrmrwy/dsh-magpie-connector/releases/tag/v0.8.0) 通过 [发布工作流](https://github.com/prgrmrwy/dsh-magpie-connector/actions/runs/49491346901)。独立候选类型检查、构建、669 项测试通过。npm `latest` 为 0.8.0，`gitHead`、SRI、来源证明中的仓库、工作流、标签、提交及摘要与实物一致。GitHub 附件与 npm 包逐字节一致，SHA256 `e13348b41c68506b6c0ce8cc95fea18cf2eaf2804a2415e9ce7b486717732640`。在 Node 24.22.3 与 0.3.0-rc.1 依赖下隔离安装正式包并导入 Host 入口。已[通知 #22](https://github.com/prgrmrwy/dsh-magpie-connector/issues/22#issuecomment-7727771959)。DSH 0.2.x 保持 0.7.7。
- 合成清单只替换订阅为 0.11.1，恢复 Cockpit 三项，沿用本地 Connector，27 个 bundle 构建 73→0。第二份独立构建因空间不足中止，改为复制首份未启动的基线并重定位绝对路径。两组分别调试后实跑，均使用相同的浏览器状态观察器。两份安装树中 bridge 客户端字节相同。原版 0.6.5 在官方状态经历运行、完成未读和切回清除时发送 0 次快照。仅在浏览器响应中补入 `uiSession.sessionStatus` 依赖后，收到 5 次快照，覆盖同一会话三个阶段。两组均验证了握手、远程编辑器 URI 捕获、Memex 转发地址复用和设置行。每组两笔正文和两笔自动标题均返回 200，停服后端口空闲且描述符消失。仅回环替身，无真实 SSH、驾驶舱或共享记忆库。此后用户决定订阅不装、驾驶舱延后。上述修复与迁移只作为将来恢复的前提。

### 默认组合隔离验收（3.10、4.2，2026-12-15）

- `456a1517` 在 0.3.0-rc.1 默认停用订阅 provider、订阅 sandbox shim、驾驶舱桥接及两个配套 shim。与 `1a192612` 对照，运行副本仅两份根 README 不同。前述旧组合的失败保留为恢复前检查，不影响本轮启用项。独立生图入口、Magpie、通用沙箱笔记和 connection-webserver 仍保留。
- 使用 Linux、Node 24.22.3、独立合成 HOME、两套 DSH_HOME 及分开的 XDG 数据目录，复用隔离工具缓存，构建命令设 `pnpm_config_ignore_scripts=true`。首次磁盘写满，另一次共用 XDG 时 Anvil 拒绝覆盖未托管目录。回收临时依赖后分离目录重做。空白 Web profile 连续 `dsh build` 为 64→0。另用已安装 0.9.12 的 0.3 合成环境清理，24→0。该组验证旧 pin 清理，未操作 0.2 生产数据。
- 两组的 Web profile 均从原 27 项集合精确减去上述五个包，22 个唯一 bundle、25 个直接依赖。五项均从依赖、安装目录、官方 `--profile web --dump-config`、客户端入口及批次消失。四个合成哨兵覆盖订阅与旧 router 认证、订阅设置及驾驶舱设置，清理和停服后逐字节、0600 不变。
- 两组分别用隔离启动器启动 127.0.0.1:3246，Chromium 各 19/19。匿名文档、Pet、Magpie、AUTO 返回 401，认证文档和 Pet 返回 200。工作区、宽度、侧栏、Pet、Magpie、AUTO、Memex 和设置入口正常。订阅与驾驶舱设置均缺席，未观测到相应 URL 请求。三批客户端加载无重复、失败或缺失，页面及控制台错误均为零。手选 Magpie，回环网关收到 high 正文和 low 标题，两笔流请求均 200，正文可见。按进程身份停服，端口及 Pet 描述符释放。未使用真实账号、共享库或托管预览播种。旧订阅模型的自动改选未验证，切换时需复核默认模型。
- Worktree controls 19 项、Memex browse-address 12 项、两个驾驶舱 shim 4 和 20 项均通过。覆盖模拟本机编辑器 URI 和本地浏览地址，未启动外部编辑器或连接真实记忆库。设置 `DSH_TEST_OFFICIAL_RUNTIME` 为隔离官方安装目录后根测试 815/815，零跳过。产物检查和 OpenSpec 严格校验通过。
- devbox 未执行。SSH 严格校验找不到 devbox 受信任的 ED25519、ECDSA 或 RSA 主机密钥，连接在登录前停止。代理初始化、远端检出和远端验收均未执行。

### 本机候选验收（4.4，用户批准的地点例外）

- 用户确认 devbox 等机器当前无法连接，指定本机或 ohmysa 机器替代。本次选本机，仅替换验收地点，不计 devbox 通过，不修改 `staged-upgrade-execution` 的通用要求。
- `git clone --no-local --no-checkout` 后 detach 到 `d661aa800db551004c642faed63506e1ec1378d2`，HEAD 一致、工作树干净、无 alternates。独立 HOME、DSH_HOME、XDG、依赖和产物，全局 Git 配置置空。`npm ci` 后 115 个 `@deepseek-ai/dsh*` 锁条目均为 0.3.0-rc.1，Node 24.22.3。构建命令设 `pnpm_config_ignore_scripts=true`，连续 `dsh build` 73→0。
- 14 个 `file:` 依赖都指向新检出的 `packages/`，22 个 bundle 与前述两组一致。官方 `--profile web --dump-config` 含 Magpie，不含订阅、驾驶舱、订阅 shim 及旧目录路径。
- 隔离启动器启动 127.0.0.1:3246，Host 进程环境的 HOME 与 DSH_HOME 指向新检出的合成目录。Chromium 19/19，三批客户端无缺失、失败或重复，页面错误为零。浏览器探针模拟 `navigator.onLine`，未改写插件响应。Magpie 正文 high、标题 low 两笔流请求均 200，按进程身份停服，端口及描述符释放。19 项是默认组合冒烟，各能力的完整实测见本文件前述分节。
- 根测试 815 项中 812 通过、1 跳过（需要 user systemd）、2 失败。一个 Unix socket 子用例 `dir-input-07` 因测试临时目录路径过长报 `listen EINVAL`，连同父测试共计 2 项失败。改用系统默认短临时目录单独重跑该文件 19/19。首次重跑时临时目录在工作树内，磁盘写满导致中止，清理后重做。
- 未合入、部署或重启，未恢复 Connector 自动回流，未使用真实账号或共享记忆库。

## 生产切换与回退步骤（待授权）

1. 合入前核对主 checkout 分支与本地 main。本地 main 为 `0fa79220`，与远端 main 的 Connector 暂停提交 `4ccb20a0` 不同。先整合最新远端 main 并保留暂停条件，确认最终候选差异后再申请合入。用户批准后用 `node scripts/ws-merge.mjs ws/https-github-com-prgrmrwy-dsh-magpie-connector-p --yes`，不裸跑 git merge。
2. 生产主机先装 Node `^24.22.3 || >=26.13.1`，现有 24.22.1 会在安装前被拒。
3. 取得用户停机授权后停止 Host，核对所有写入进程均已退出。按 4.3 的离线顺序对 `~/.dsh` 取一致快照，核对 SQLite 两库及 WAL/SHM、会话 JSONL 与关联路径，外置记忆库和凭据库另行独立备份，记录校验值和权限。任一项无法证明一致时不得切换。订阅已停用，数据保留不迁移。
4. 从主 checkout 执行 `dsh build`，连续第二次应无变化，`grep -c '.worktrees/' ~/.dsh/profiles/web/package.json` 为 0。
5. Host 已停止，由用户在外部终端启动 `dsh`，不假定当前会话仍可调用 restart。启动后用 `dsh history` 核对，刷新 3080 复查默认组合。旧会话若选过订阅模型，需手动改选。
6. 合入后在主仓整合独立库已发布的 0.8.0 历史，保留本地官方模型目录测试，再移除 `.github/workflows/mirror-release.yml` 中三处 Connector 暂停条件并复审。
7. 回退时同样停止所有写入并核对，另存含新增数据的候选目录。恢复第 3 步的快照，以及切换前实际运行的精确代码、清单、锁文件和运行体。`0fa79220` 只是演练基线，切换当时核对一致才可直接使用。`dsh build` 后由用户启动。0.3 写入的新增记录不自动带回，按 4.3 的离线恢复顺序处理。

## 归档（4.5）

- 任务分支已合入远端 main 的 `4ccb20a0`，三处 Connector 暂停条件保留。五份 delta 规范的 16 条 MODIFIED 需求整块同步到主规范，无场景丢失。`openspec validate --specs --strict` 同步前后失败集合相同，均为既有的需求过长警告。部署、停机和重启未执行。

## 离线升级与恢复（4.3）

- 从 `0fa79220` 的工作区清单和依赖锁用 `npm ci --ignore-scripts` 重建旧依赖。两版使用官方 AgentLoop 和进程内合成模型，各进程退出后才复制。旧 0.2.2-rc.1 写入 v4 zstd 事件 12 条，合成配置、清单、会话锁和日志逐文件校验 SHA-256。0.3.0-rc.1 从独立副本读回首轮，`workingDirectory.set` 写入第 13 条不可忽略的 `workspace-root/change`。完成下一轮后另存候选，独立进程读回 28 条和目录投影。旧版仅打开由备份完整恢复的另一目录，续聊后冷读 22 条。日志摘要前缀依次为切换前与恢复前 `a67d132e3f9b`、候选 `1449bfa320c7`、旧版续聊后 `e63d0c79ee01`。
- Pet 库 `plugins/dsh-pet/state.sqlite` 独立备份。旧 Pet 0.2.16 写入一条合成任务，候选 Pet 0.3.0 在副本追加，冷读两条，旧版恢复后仅一条，SHA-256 与原始备份一致。域版本 20、user_version 0、DELETE 模式，退出后无附属日志。
- 旧基线使用 JSONL。旧锁文件无可选会话 SQLite 包，`npm view @deepseek-ai/dsh-session-persistence-sqlite versions --json` 也无 0.2.2-rc.1。补充实验按官方 v1 DDL 写入由旧 JSONL 读回的两条合成事件，官方 0.3 将副本迁至 v3，追加后冷读三条。恢复 v1 库与备份字节一致，解码两条旧帧。未验证旧版官方 SQLite 插件。仅对可丢弃副本重定位 `.segments` 中校验过的绝对数据库路径。会话库运行时存在 WAL 和 SHM，退出后均消失。两库 integrity_check 均正常，无外键违例。
- 回退先停止所有写入进程，保全含新增数据的候选完整目录及相应版本。分开核对两库、关联文件、日志和配置。若仍有附属日志，停止本次文件复制并先取得一致快照。恢复切换前整套备份、原路径、代码、清单、依赖锁与精确运行体，核对校验值后才允许旧版打开。新增数据保留在候选副本，不自动合回。以上只使用隔离合成数据，未执行生产恢复。

## 工具链（3.1）

根 engines 与锁文件的 Node 范围等于官方 0.3.0-rc.1 发布包的 `^24.22.3 || >=26.13.1`。Linux x64 隔离 Node 24.22.3、26.13.1 各运行 launcher-bootstrap 和 launcher-install，均 9/9。实际 24.22.1 在安装前拒绝，24.22.3 识别健康依赖并跳过安装。三处 shell 入口缺少 Node 时均报告新范围。对 major 22–28、minor 0–25、patch 0–5 的稳定版、-rc.1、+build.1 共 3276 例与 semver.satisfies 一致。CI 矩阵解析为 .nvmrc 和 26.x，未运行远端 CI。本步仍使用旧版 DSH 清单，未部署。

## 0.3 身份、单实例释放与请求时序（2.2）

- 复用上述 0.3 队列组合。A 首次完成并销毁后，保持 B 阻塞，再冷恢复 A。两者 rootOf 都是同一个父对象。用已销毁的旧 A 和复用当前 A 的 id、session 的普通对象分别查询，都返回 UNAUTHORIZED。来源、直接父和本次登记仍需独立核验。
- 另起一组，阻塞 B 后新建 A。核实父对象、树根、local、parentSessionId 和 start 对象后，调用 A 本次 activation 的 dispose 并放行模拟流。A 同一 runId 的 end 为 aborted，收到精确对象的 disposed 且注册表已无 A，B 对象不变并可完成。这仅测释放接口。访问变更不得主动结束忙碌轮次。上文冷恢复没有新的释放句柄，旧句柄无效，仍存活且无法单独释放时按设计返回 LOCUS_BUSY。实际 Pet 并发唤醒、退出后再查与 CAS 另验。
- 目标 AgentLoop 配模拟适配器，主会话以 medium 开始。在 agent/pre-step 仅用 model.select 改为 high，当前选择变成 high，首个 agent/request 和适配器仍为 medium。同时改写本步 modelSelection 后两处均为 high。迁移须保留本步更新。
- 子会话使用真实 allowedRoutes 读取初始许可，在 agent/request 调用现有 validatePolicyRoute。脚本适配器首调用返回暂时错误，agent/request-error 要求重试。正常组两次均通过第 1 轮第 1 步检查并调用适配器。分别模拟降低上限、移除目录项、替换实时许可，三组第二次检查均拒绝，适配器各只调用一次。另以不含该模型的 captured 列表起步，首次就拒绝，调用数为零。目录、许可变更与重试策略是探针注入，未挂载完整 AUTO。

## 旧版准入、技能和离线副本

- Memex 用 `npm -w packages/dsh-memex test -- test/{eval-memex-tools-runtime,eval-judge-runtime,acceptance}.test.ts`，47/47。脚本模型验证 AgentLoop 的记忆调用和裁判首请求，另用真实 0.4.1 内核读取临时库并拒绝未绑定范围。使用 npm --prefix 会改变子进程 npm root -g，导致内核定位失败。独立临时 HOME 和 DSH_HOME 挂载旧版 skill、commands 并调用编译后的 dsh-openspec.apply（关闭更新检查，开启全部工作流），列出七项，propose、apply-change、archive-change 各一份且可读。只扫描文件目录找不到动态技能。
- AUTO 的 bundled-skill、selection、host、policy-host 四套集成 114/114。Collab 用完整包脚本通过 Vitest 187 项及 Node 制品测试 2 项，不能将 Vitest 的文件参数传给末尾 node --test。另在旧版父子探针里用 buildForkSeed 和 agents.create 从父的一条事件创建普通分叉。提取 SessionAccess，使用实际 AgentRegistry、空归档列表和无托管声明的环境，普通分叉以 dsh-session 通过，受托子会话不可作为普通调用者，销毁分叉后原 guard 返回 false。
- 两版装载官方文件工具与 PTC，为 read_image、glob、grep、web_search 提供占位定义。两个独立 scope 中仅 A 应用 LOCUS_SAFE_TOOL_FILTER。旧版查嵌套执行器使用的 tools.executable，目标查 registry.bindings。A 保留 read，排除 edit、write 和目标新增的 apply_patch，B 保留各版所有上述文件工具。只核验解析，未运行 run_code 程序，也未证明同层注册可被过滤。
- 将 locus-official-queue-turn 在临时目录参数化，分别对 createOrOpenDefaultQa 和 ensureGroup 创建的两个入口运行。每次断言两群入口不同、主会话相同，再取对应持久行接入原夹具。从授权后的 handleAdmission 投递 B，A 尚未结束时 B 已入队且尚未认领。两例均在第 2 轮以 user 认领 B，消息 ID 回查到原投递，父级回复仍在第 1 轮。使用模拟群服务及固定的当前行解析，未走外部授权或发送消息。重启沿用上文共用端口测试。
- 旧版合成父子首轮后停进程，复制日志目录及 manifest 到备份，再恢复到独立目录。两份 zstd、两份锁文件和清单逐文件 SHA-256 相同。旧版进程只从恢复目录打开日志，保留首轮内容，第 2、3 轮 user 消息 ID 匹配，退出后原目录与备份仍逐字节相同。没有用清单重建运行体。升级写入、可选会话 SQLite 和 Pet 库恢复留给 4.3。

## 复跑步骤与未覆盖场景

任务 1.4 的旧版适用项已按上文分层复跑。仅旁问 1.4.7 有结果查询与划选，0.3 才有 Peer、侧会话及新计费回退，这些只在对应版本验证。

- AUTO 的 policy-host.integration 中首个子请求到达模拟适配器，降低推理上限或使模型目录不可用后，同一步的重试都被拒绝。Memex 的 eval-judge-runtime 中正常首请求调用一次适配器，额外完整章节、错误身份均在调用前拒绝。judge-gate 对出现的时钟、上下文和目录做校验，未要求每段都出现。目标侧请求时序与身份见 2.2 探针，完整插件仍需复测。
- locus-access-mode 用模拟 drain 验证仅收到 A，B 的存活、驻留与记录保持不变。实际旧宿主验证了忙时拒绝和自然退出后降级。目标侧释放限制见 2.2，两个 preset、绑定会话的工具执行及 PTC 嵌套调用属 3.8。旧版 PTC 对照止于解析。旧版恢复验证使用 JSONL，未启用可选会话 SQLite。升级写入及数据库分别恢复属 4.3。

使用隔离 home、临时仓库、合成会话和测试凭据。每波记实际启动包和版本、客户端加载来源、操作结果和旧版差异，首次异常停止增加插件。

- 在普通会话和忙碌会话输入含唯一标记的 `/btw` 旁问，核对回复、主会话未被写回及非白名单工具被拒。换会话和未认证访问均不得取回结果。新版再验证划选和断线取回。禁用、恢复后分别检查命令消失、仅注册一次。连续第二次构建应无变化。
- 打开设置与侧栏，验证 Magpie 路由、推理档位、图像设置、订阅、标题复制、品牌图标、宽度和资源标签。切换和重载后无重复注册。用模拟凭据分别检查账号与密钥有无、撤销、搜索目标域、工具可见性及付费来源。固定搜索提供方不代表固定计费方式。
- 创建普通分叉和受托子会话，检查 AUTO 首请求、撤权和 Collab 最终准入。在真实裁判首请求核对上下文、时间、目录及章节边界，插入额外内容应在发送前拒绝。确认普通会话的记忆读取与 OpenSpec 技能可用。
- 在临时 Git 仓库创建和恢复绑定，核对工作根变化、归档及未合入保护。Worktree 管理操作保留本地来源检查，0.3 缺少 owner Peer、未认证、错误来源或鉴权服务不可用时均不得变更状态。浏览器嵌入、WebSocket 与 Pet 入口分别验证正常访问及拒绝。
- 让 QA 和 Locus 忙时收到追问，验证下一轮用户消息及重启恢复。切换访问模式只释放目标。核验 Pet 当前和旧版标题缓存命中时不解压整份日志，检查省略路径的搜索、执行器中断工具与嵌套 PTC 权限。可选会话 SQLite 与 Pet 数据库分开备份和验证。
