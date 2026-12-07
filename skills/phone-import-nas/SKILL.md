---
name: phone-import-nas
description: 把手机照片/视频导入家里 NAS 的 Synology Photos 共享空间（/volume1/photo），按「有 GPS → 根目录地名文件夹平铺；无 GPS → 手机杂项/<手机来源目录>」落盘，自动按内容去重、跳过截图、生成清单与回滚脚本，搬完 Synology Photos 的时间轴/地点按 EXIF 自动重建。用户说「手机导入 nas」「导入手机照片」「把手机相册同步到 NAS」「整理手机照片」「重导某次旅行照片」时使用。
whenToUse: 用户要把手机相册/视频归入 NAS 共享空间、补齐上次导入、或重导某次旅行时。不用于给照片打标签、不用于删除 NAS 上的照片、也不用于在 Synology Photos 里建相册（那些不是本技能）。
---

# 手机导入 NAS（phone-import-nas）

把一批「已经在 NAS 上的手机媒体来源目录」按固定规则归入共享空间 `/volume1/photo`。
脚本：本技能 `scripts/phone_import.py`（部署到 NAS 的 `/volume1/backup/phonemig/bin/phone_import.py` 后执行）。

## 目标布局（2026-11-27 重构后约定，不要改）

```
/volume1/photo/<地名>/<原文件名>                 有 GPS：浙江/上海/日本/澳大利亚…，一层平铺，不建年/月
/volume1/photo/手机杂项/<手机来源目录>/<原文件名>  无 GPS：WeiXin/Gallery/Camera/Lark/根目录…
```

- 时间、GPS 只留 EXIF，由 Synology Photos 的时间轴/地点/人物使用；**不要**再为年/月建目录。
- 文件名一律保持手机原样，不重命名。
- 库里原有「不是地名」的文件夹（家庭/相机照片/iPhoneX/4维/电脑图片/2022.6.x婚礼）不参与自动归类，也不要往里写。
- 布局说明文档：`/volume1/backup/phonemig/手机相册目录说明-20261127.md`。

## 前置检查（缺一个就停，不要猜）

1. `ssh -o BatchMode=yes nas 'echo ok'` 可用（Synology DS920+，账号 prgrmr；**该机 SFTP 关闭，`scp` 会 connection closed**，传文件用 `ssh nas 'cat > 目标' < 本地`）。
2. NAS 上有 `python3`（3.8）和 `exiv2`（0.27.5，读 JPEG/HEIC）；视频 GPS 由脚本自己解 MP4 的 `©xyz`。
3. 来源目录已在 NAS 上：Synology Photos 移动备份（`/volume1/homes/<user>/Photos/MobileBackup/<机型>/DCIM|Pictures`）、adb pull 后传上来的 DCIM+Pictures、或 U 盘拷贝目录。
4. **先问用户来源目录是哪个**，不要自己在 NAS 上乱猜路径。

## 流程

1. **部署脚本**（每次改脚本后都要重传）：

   ```bash
   S=~/.dsh/skills/phone-import-nas/scripts/phone_import.py
   ssh -o BatchMode=yes nas 'cat > /volume1/backup/phonemig/bin/phone_import.py && chmod +x /volume1/backup/phonemig/bin/phone_import.py' < "$S"
   ```

2. **先 dry-run 看判定**（不写库）：

   ```bash
   ssh -o BatchMode=yes nas 'python3 /volume1/backup/phonemig/bin/phone_import.py \
     --input <来源目录> --dry-run --verbose'
   ```

   报告里必须确认三件事：`落盘分布` 是否合理、`重复跳过` 是否符合预期、有没有「有 GPS 但匹配不到地名」的簇。

3. **未知 GPS 簇 → 问用户，不要自己命名**。已知地名可以直接给锚点：

   ```bash
   # 整批强制归到某个地名（用户确认这是某次旅行）
   --assume-region 云南
   # 或者给新地名加锚点（CSV：name,lat,lon），其余仍走就近匹配
   --region-map /tmp/new-regions.csv
   ```

   地名要加进 `DEFAULT_REGIONS` 或 `--regions-file`，之后才会被当成锚点来源。

   更精确的做法是 `--assign-csv`（`name,lat,lon,radius_km`，按行顺序首中即用）：先按库内锚点匹配，匹配不到才套规则，适合「这一簇坐标就是某次行程」的情况（如 2019-10 土耳其写成 6 条伊斯坦布尔/卡帕多奇亚/安塔利亚/棉花堡/伊兹密尔/费特希耶规则），不会像放大 `--max-km` 那样误伤邻近地区。

4. **正式跑**（默认 copy，不删来源）：

   ```bash
   ssh -o BatchMode=yes nas 'python3 /volume1/backup/phonemig/bin/phone_import.py --input <来源目录>'
   ```

   产物在 `/volume1/backup/phonemig/import-<时间戳>/`：`manifest.csv`（old/new/bytes/action/region/taken/lat/lon/dup_of）、`report.md`、`rollback.sh` + `rollback.list`、`screenshots.csv`。

5. **校验**：`find /volume1/photo -type f -not -path '*/@eaDir/*' | wc -l` 的增量应等于报告里的「导入」数；抽查 2-3 个新文件落地位置和 `dup_of` 是否指向正确原文件。

6. **留档**：把这次来源、数量、未知簇处理方式补进布局说明文档的「导入记录」；清单留在 `import-<ts>/` 不要删。

7. **是否删除来源**：只有用户明确同意后才加 `--cleanup-source`（会再写 `cleanup-source.csv`，只删全部校验通过的 copy 源文件）。

## 整机内部存储备份怎么提（如 `/volume1/backup/ALN-AL00`）

1. 先盘结构再动手：`os.walk` 统计媒体分布，别一上来就 `--input` 整机。
2. 真正是相册的通常只有一处，例如小米 `MIUI/Gallery/最近项目(6)`（1167 个，3.2GB）；其余多半是资源目录。
3. **隐藏目录默认跳过**（`.cache`、`.thumbnails`、`.File_Recycle` 等）：`huawei/Themes/.cache` 是主题/壁纸预览（自带 `.nomedia`），`Movies/.thumbnails` 是视频缩略图，都不是相册原图。确实要提时加 `--include-hidden`，并单独给来源桶。
4. 非 DCIM/Pictures 结构必须配 `--source-map`（`相对路径前缀|来源名`），否则无 GPS 的文件会全落进同一个顶层目录名。示例：

   ```
   MIUI/Gallery|Gallery
   Download/com.huawei.distributedpasteboard|Clipboard
   Huawei Share|HuaweiShare
   ```

5. 整机备份里常混着多个老行程；先 `--dry-run` 看「未知 GPS 簇」，再逐簇写 `--assign-csv`，直到「未匹配」清零。
6. 去重要多根：老视频可能在 `/volume1/video`，用 `--dedupe-extra /volume1/video` 一起比，避免重复入库。

## 硬规则（踩过坑的）

- **dup 行绝不删除任何东西**：`action=dup-library/dup-batch` 的 `new_path` 是空，真正路径在 `dup_of`；回滚只处理 `copy`/`move` 行并按字节数校验。2026-11-28 就是因为回滚脚本按 `new_path` 全删，误删了库里 2 个原文件（`浙江/IMG_20220510_214428.jpg`、`浙江/IMG_5963.HEIC`）。
- **测试必须在隔离假库里做**：`--photo-root /tmp/fakephoto --state-dir /tmp/fakestate`，绝不要拿真实 `/volume1/photo` 当试验田。
- 不重命名、不覆盖：同名不同内容自动 `_1`/`_2` 后缀；同名同内容算重复跳过。
- 截图（`Pictures/Screenshots`）不导入，只进 `screenshots.csv`；用户明确要才 `--include-screenshots`。
- 不联网、不装依赖、不重启 Host、不擅自删除用户数据。
- 首次跑要建「库内锚点 + 大小/哈希缓存」（`$STATE/.index/`，约 1-2 分钟），之后走缓存。

## 已知边界

- 分类靠「库内已有照片的 GPS 就近 30km」推断地名，不是行政边界多边形：新地方第一次出现会落到未知簇，必须人工命名；边境/相邻城市可能归错，dry-run 时看 `dist` 判断。
- 无 GPS 的视频、HEIC 读取失败的文件 → 进 `手机杂项/<来源目录>`（不会丢，但位置是「无地域」桶）。
- 搬完 Synology Photos 会自动重建 `@eaDir` 缩略图（4 千多文件约 7 分钟）；App 里时间轴不全就去「设置 → 共享空间 → 重新索引」。

## 参数速查

```
--input DIR          必需，来源目录
--photo-root PATH    默认 /volume1/photo（测试时改成假库！）
--state-dir PATH     默认 /volume1/backup/phonemig
--regions-file FILE  地名列表，一行一个（覆盖内置）
--region-map FILE    新锚点 CSV: name,lat,lon（走 --max-km 半径）
--assign-csv FILE    归属规则 CSV: name,lat,lon,radius_km（库内锚点优先，未命中才套，首中即用）
--source-map FILE    来源目录映射，每行 相对路径前缀|来源名（非 DCIM/Pictures 结构必配）
--dedupe-extra PATH  额外去重根，可重复（如 /volume1/video）
--include-hidden     连隐藏目录里的媒体一起提（默认跳过 .cache/.thumbnails）
--unknown-dir DIR    未知 GPS 的文件放这里（默认不导入只报告）
--max-km 30          就近匹配半径
--mode copy|move     默认 copy
--cleanup-source     校验通过后删来源（需用户同意）
--include-screenshots / --no-dedupe / --dry-run / --verbose
```
