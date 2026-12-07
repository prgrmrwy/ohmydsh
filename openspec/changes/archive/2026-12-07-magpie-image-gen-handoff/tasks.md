# Tasks

## 1. 传输层

- [x] 1.1 `transport.ts`：`QUERY_RULES` 增加 `GET /models`，只放行单个 `kind=image`（新增值约束）
- [x] 1.2 测试：`kind=video`、`kind=image&format=text`、`kind=chat,image`、`POST /responses?kind=image` 在发出前被拒绝；`GET /models?kind=image` 被放行；目录同步仍然不带 query

## 2. 生图能力检测（host）

- [x] 2.1 `runtime.ts`：实现 `imageLines(refresh)`，逐线路给出 `available/none/access/incomplete/error`，带超时、单飞、按身份指纹缓存，原因按规则脱敏
- [x] 2.2 解析生图条目：`kind:"image"` 或 `modalities.output` 含 `image`；`edit` 由 `image-edit` 或 `modalities.input` 含 `image` 判定
- [x] 2.3 `routes.ts`：注册 `GET|POST /api/dsh-magpie-connector/image-lines`
- [x] 2.4 测试：spec「生图能力检测」「生图条目判定」「生图检测的并发、缓存与脱敏」中的全部场景

## 3. 复制线路 Key（host）

- [x] 3.1 `routes.ts` / `runtime.ts`：只接受 POST 的 `/api/dsh-magpie-connector/line-key`，请求体严格为 `{lineId}`，只返回完整直连线路的 key，带 `Cache-Control: no-store`
- [x] 3.2 测试：spec「复制线路 Key」中的三个场景（成功、拒绝、设置读取仍不回显），并断言日志和设置文件里不出现 key

## 4. 设置页「生图」区块（client）

- [x] 4.1 `SettingsPage.ts`：新增 `ImageGenHandoff` 区块，提供刷新、逐线路状态、复制 Base URL / Key / 模型 id；Access 线路显示说明，不提供复制入口
- [x] 4.2 `locales.ts`：中英文案，包括粘贴说明、模型可以留空、剪贴板提醒
- [x] 4.3 UI 测试：复制入口的显示规则；复制 Key 后 key 不出现在 DOM 中；剪贴板写入失败时提示失败

## 5. 发布与收尾

- [x] 5.1 更新 README（中英）的生图说明，并在 CHANGELOG 的 `Unreleased` 段登记；版本号在发版时确定（已有其它未发布条目，此处不单独升版）
- [x] 5.2 `dsh.yaml`：更新信任面说明（key 只在点击复制时回传浏览器；新增 `?kind=image` 检测）；pin 随发版更新
- [x] 5.3 运行包内 `npm run typecheck`、`npm test`、`npm run build`，以及仓库级 `npm test`、`npm run check:artifacts`，再用 `openspec validate --strict`
- [x] 5.4 在 worktree 预览中验收：真实线路显示 `codex/gpt-image-2`，复制出的 Base URL 和 Key 填进 image-gen 后能出图（需用户确认会产生一次真实生图）
