# Record My Learning v2.0.0

> 作者：**Meng Yi** · 面向 Obsidian 的本地优先笔记变更记录插件。插件显示名为 **Record My Learning**；插件 ID、安装目录、项目目录与包名为 **`record-my-learning`**。

用类似 Git 的字符级 diff 记录笔记修改：待记录 diff 暂存在不会被 Obsidian Sync 同步的隐藏目录 `local/`；在右侧**记录面板**确认后，写入按月压缩的 JSON 同步月片。记录直接看**回顾视图**时间线即可；需要原生 Markdown 时再导出到仓库外，格式与旧月记一致。

## v2.0.0 主要变化

- **压缩 JSON 同步存储（破坏性存储变更）**：记录改为 `<记录根目录>/YYYY-MM.ncl.json.gz`（gzip 压缩 JSON，schemaVersion 1）。记录行中的来源引用保存在 JSON 字段里，不再生成 Markdown 链接，因此不会给 Obsidian 带来出链、反向链接或图谱连接。
- **旧 Markdown 自动迁移**：启动时把记录根目录直属 `YYYY-MM.md` 中可识别的插件记录迁移到压缩月片；原文件归档到 `<记录根目录>/legacy/YYYY-MM.md.bak`（保留手写内容与原始字节，不自动删除），并清理 Obsidian 对归档路径的元数据缓存。旧冲突副本保持只读不动。
- **回顾视图直接读取压缩月片**：不再解析 Markdown 月记；时间线、活跃记录、搜索、状态/来源筛选与统计保持原语义。月片损坏或不可读时报错并保留原文件，不覆盖。
- **AI 回顾寄语（每自然周自动更新一次）**：回顾视图「活跃记录」下方新增淡紫 → 暖杏渐变寄语区，周 / 月 / 年 / 全部各一句；衬线体主标语 + 实时统计证据 + 「换一句」。每个所选范围在同一自然周（本地周一 00:00 起）至多自动生成一次，跨周自动刷新；「换一句」立即刷新当前范围。缓存只存本机 `local/review-motto-cache.json`（最多 48 条，不写入 `data.json`、月片或来源笔记，不随 Sync 同步）。AI 未开启、未配置或失败时明确使用本地生成文案；AI 请求只含所选范围统计、笔记名与已有摘要片段，不发送笔记正文。
- **时间线记录右键删除**：回顾时间线卡片右键打开菜单，选择「删除记录」并确认后，从对应压缩月片中永久移除该条记录；只删这一条，不改来源笔记、本地待记录或其它记录，并同步刷新目标哈希。旧 Markdown 回退记录只读、菜单项禁用。
- **回顾卡片点击行为**：不再跳转到记录月片。摘要被截断或已展开时，点击卡片空白处可展开/收起长摘要；短摘要卡片点击无动作。时间标签不再是链接。
- **复合拓展名识别**：`.mtn.md`、`.excalidraw.md` 等多点拓展名会作为独立拓展名列出和匹配；未显式配置时先沿用 `.md` 的包含状态，显式排除（如排除 `.mtn.md`）只影响对应复合类型。
- **原生 Markdown 导出**：命令「导出记录为 Markdown」、回顾顶部「导出记录」、回顾空状态「导出记录」、记录面板「导出本月记录」与设置页快捷入口。支持仅本月/全部记录；默认导出到仓库旁的 `Record My Learning Export` 文件夹，强制要求导出目录在当前 Obsidian 仓库外（避免导出文件中的 `[[…]]` 再次被索引）。每月份输出 `YYYY-MM.md`，内容为 `## YYYY-MM-DD` 标题 + 单行记录（来源链接、字数、三色比例条、摘要、状态标记、`%% ncl:… %%`）。
- **来源重命名跟随**：文件或文件夹重命名、移动时，插件同步更新受影响月片中的 `sourcePath`/`sourceName`，并保留失败重试队列 `local/rename-patches.json`；不依赖 Obsidian 内部链接机制。
- **设置与命令**：设置仍为 12 个字段；命令仍为 7 个，原 `open-current-period-note`（打开当前周期记录笔记）已被 `export-records-markdown`（导出记录为 Markdown）替换。
- **版本元数据**：`manifest.json` / `package.json` / `package-lock.json` 根版本 / `versions.json`（新增 `"2.0.0": "1.6.0"`）/ esbuild banner / 文档同步至 v2.0.0。

![Record My Learning 在阅读视图中的单行记录效果](docs/images/reading-view.png)

> 上图为 v1.2 期间的旧界面/旧格式截图，不是 v2.0.0 界面；`docs/images/` 待重拍。

## 快速入口

- **文档总索引**：[docs/index.md](docs/index.md)
- **使用手册**：[docs/guide.md](docs/guide.md)
- **设计说明**：[docs/DESIGN.md](docs/DESIGN.md)
- **更新日志（CHANGELOG，GitHub）**：[CHANGELOG.md](https://github.com/71-MengYi/RecordMyLearning/blob/main/CHANGELOG.md)（仓库根文件，不随安装包分发）

## 功能一览

- **字符级净 diff**：多轮编辑合并为「上次基线 → 当前」的一份净变更；改回原文不产生无效记录。
- **隐藏本地暂存**：待记录只写 `.obsidian/plugins/record-my-learning/local/`，目标记录与源笔记在提交前不被写入。
- **压缩 JSON 月片**：每月一片 `YYYY-MM.ncl.json.gz`，结构化保存时间、本地日期、来源、统计、样式开关、摘要、删除/快照标记与记录 id；不产生 Obsidian 出链。
- **单月内合并与同步冲突**：正常追加按记录 id 去重并保留外部记录；遇到月片漂移/不可读/写入失败时保留 pending，冲突弹窗提供「合并到最新记录（保留双方）」与「另存为副本」。冲突副本命名为 `YYYY-MM.冲突副本-*.ncl.json.gz`，只读保留、不进入回顾。
- **记录范围选择器**：Obsidian 设置页「记录范围」分区，拓展名胶囊（绿包含/红排除，默认仅 `.md`，新拓展名默认排除，已保存项删空后保留，`.mtn.md` 等复合拓展名单独列出并先沿用 `.md` 状态）+ 文件夹树（只排除并向下继承，不做子级反向包含）；草稿由「取消 / 保存」提交；旧 `excludedFolders` 自动迁移。
- **回顾视图（时间线可右键删除单条记录 + AI 回顾寄语）**：周/月/年/全部活跃记录 + 按日期区块分组的可搜索时间线；直接读取月片字段，除用户确认删除单条记录与写入本机寄语缓存外保持只读。活跃记录下方按所选范围展示每周更新的寄语（AI 可用时为 AI 生成，否则明确标注本地生成），证据行实时展示活跃日 / 记录数 / 笔记数。
- **记录面板**：待记录统计、目标月片路径、自动记录状态、冲突条、主按钮「记录全部（N 篇）/处理冲突」、次按钮「导出本月记录」、行级 diff 预览。
- **可选 AI 总结与回顾寄语**：新安装默认关闭；成功 AI 摘要无前缀，本地回退保留「本地回退（原因）：」；AI 请求只发 diff/摘要/统计或所选范围的统计、笔记名与已有摘要片段；回顾寄语按自然周缓存复用。
- **阅读视图增强（仅导出/旧 Markdown 可选）**：仍保留给导出或旧 Markdown 的展示；新记录不再生成 Markdown 月记。
- **自动记录**：关闭 / 30 分钟 / 1 小时 / 2 小时或手动输入小时数（默认关闭），到点写入当月压缩月片。

## 安装

1. 解压 `release/record-my-learning-2.0.0.zip`（或使用 `release/record-my-learning/` 文件夹）。
2. 把 `record-my-learning` 文件夹复制到 `<你的仓库>/.obsidian/plugins/record-my-learning/`。
3. 重启 Obsidian 或重新加载仓库，在「设置 → 第三方插件」启用「Record My Learning」。
4. 打开「设置 → Record My Learning」确认记录根目录与记录范围；旧版 `YYYY-MM.md` 会在工作区就绪后自动迁移并归档。

## 数据与同步边界

- 待记录（pending）、目标哈希、运行状态、重命名重试队列与回顾寄语缓存（`review-motto-cache.json`）保存在插件 `local/`，不随 Obsidian Sync 同步。
- 记录月片 `<记录根目录>/YYYY-MM.ncl.json.gz` 随仓库同步；压缩文件本身不加密，敏感度与旧月记相同。
- API Key 保存在系统密钥存储（旧版回退 `local/secrets.json`），不写入 `data.json`、文档或记忆。
- 导出必须选在仓库外；若放回仓库，Obsidian 会再次把导出 Markdown 中的 `[[…]]` 识别为内部链接。
- 真实双端 Obsidian Sync（`docs/PLAN.md` §8.6 SY-1–SY-11）尚未执行，**D5 发布门槛未关闭，不得宣称已通过 Sync 兼容验收**。

## 项目结构

```text
.
├── manifest.json              # Obsidian 插件清单（id=record-my-learning，name=Record My Learning，v2.0.0）
├── src/
│   ├── core/record-store.ts   # 压缩月片格式、gzip 编解码、校验、并集与来源重命名
│   ├── core/record-migrate.ts # 旧 YYYY-MM.md 记录提取与迁移
│   ├── core/record-export.ts  # 导出为现行 Markdown 格式
│   ├── core/ledger.ts         # 捕获、提交、冲突、迁移、重命名重试
│   ├── core/record-history.ts # 回顾模型（支持压缩月片与旧 Markdown 回退）
│   ├── core/review-motto.ts   # 回顾寄语事实摘要、周缓存与生成协调
│   ├── ui/review-view.ts      # 回顾视图（直接读取月片、卡片长摘要展开、右键删除菜单）
│   ├── ui/export-modal.ts     # Markdown 导出弹窗（仓库外目录校验）
│   └── ui/record-panel-view.ts / settings-tab.ts / modals.ts
├── tests/                     # Vitest 测试（19 个文件、345 个用例）
├── docs/                      # guide / DESIGN / index / PLAN / images
├── dist/main.js               # 当前构建产物（不提交，由发布包分发）
└── release/                   # 本地产物：record-my-learning-2.0.0.zip、SHA256SUMS.txt
```

## 开发与验证

```powershell
npm run typecheck
npm test
npm run build
npm run package
```

本机受限沙箱使用绝对路径 Node 执行：`node node_modules/typescript/bin/tsc --noEmit`、`node node_modules/vitest/vitest.mjs run --pool=threads`；esbuild 使用同版本 CLI 按 `esbuild.config.mjs` 同一生产参数构建。

当前验证状态（2026-12-30）：

- 类型检查：`tsc --noEmit` 0 错误；自动化测试：**19 个测试文件、345 个用例全部通过**。
- 真实 Obsidian 1.15.0 隔离测试仓库（独立 `--user-data-dir` + CDP）：旧 `YYYY-MM.md` 成功迁移为 `YYYY-MM.ncl.json.gz` 并归档；回顾从压缩月片读取 2 条记录；短摘要卡片点击无动作、长摘要卡片点击展开/再点收起且不切换活动文件；导出命令打开窗口，仓库内目录被拒绝，仓库外导出 `2026-12.md` 成功；迁移后归档路径元数据缓存即时清空（`resolvedLinks` 为空），重启后旧归档同样不产生任何内部链接记录。
- 2026-12-30 增量实机自测（真实 Obsidian 1.15.0 + 真实鼠标事件）：范围选择器显示 `.mtn.md` / `.excalidraw.md` 独立胶囊并继承 `.md` 包含状态，切换保存后 `data.json` 正确记录包含/排除列表，运行期修改 `.excalidraw.md` 生成待记录而排除的 `.mtn.md` 不生成；回顾卡片右键菜单显示「删除记录」，确认后仅移除目标记录并刷新时间线，`普通笔记.md` 与其它月片记录保持不变。
- 2026-12-30 回顾寄语增量实机自测（真实 Obsidian 1.15.0 + 浅色 / 深色主题 + 本地 mock AI）：AI 关闭时本地回退且零网络请求；外部设置重载启用 AI 后按范围各生成一次并复用当周缓存；「换一句」立即刷新；重启后周缓存复用、仅过期范围自动重生；缓存只落 `local/`，不进入 `data.json`；60 项断言通过，运行期无异常。
- 说明：`dist/main.js` 已按当前源码重建（384,264 字节）；`release/` 仍为之前本地打包的 v2.0.0 产物，本次未重新打包。
- 真实双端 Obsidian Sync、真实第三方 AI、移动端、Obsidian 1.6.0 最低版本实机与视觉矩阵未验证；`docs/images/` 仍为旧图。

## 许可证

[MIT](LICENSE) © 2026 Meng Yi
