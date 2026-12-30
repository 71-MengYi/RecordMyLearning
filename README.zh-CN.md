# Record My Learning v2.0.0（简体中文）

> 作者：**Meng Yi** · 面向 Obsidian 的本地优先笔记变更记录插件。插件显示名为 **Record My Learning**；插件 ID、安装目录、项目目录与包名为 **`record-my-learning`**。英文主文档见 [README.md](README.md)。

用类似 Git 的字符级 diff 记录笔记修改：待记录 diff 暂存在不会被 Obsidian Sync 同步的隐藏目录 `local/`；在右侧**记录面板**确认后，写入按月压缩的 JSON 同步月片。记录直接看**回顾视图**时间线即可；需要原生 Markdown 时再导出到仓库内 `Record My Learning Export` 文件夹，桌面端与移动端均可使用。

## v2.0.0 主要变化

- **压缩 JSON 同步存储（破坏性存储变更）**：记录改为 `<记录根目录>/YYYY-MM.ncl.json.gz`（gzip 压缩 JSON，schemaVersion 1）。记录行中的来源引用保存在 JSON 字段里，不再生成 Markdown 链接，因此不会给 Obsidian 带来出链、反向链接或图谱连接。
- **旧 Markdown 自动迁移**：启动时把记录根目录直属 `YYYY-MM.md` 中可识别的插件记录迁移到压缩月片；原文件归档到 `<记录根目录>/legacy/YYYY-MM.md.bak`（保留手写内容与原始字节，不自动删除），并清理 Obsidian 对归档路径的元数据缓存。旧冲突副本保持只读不动。
- **回顾视图直接读取压缩月片**：不再解析 Markdown 月记；时间线、活跃记录、搜索、状态/来源筛选与统计保持原语义。月片损坏或不可读时报错并保留原文件，不覆盖。
- **AI 回顾寄语（每自然周自动更新一次）**：回顾视图「活跃记录」下方新增淡紫 → 暖杏渐变寄语区，周 / 月 / 年 / 全部各一句；衬线体主标语 + 实时统计证据 + 「换一句」。每个所选范围在同一自然周（本地周一 00:00 起）至多自动生成一次，跨周自动刷新；「换一句」立即刷新当前范围。缓存只存本机 `local/review-motto-cache.json`（最多 48 条，不写入 `data.json`、月片或来源笔记，不随 Sync 同步）。AI 未开启、未配置或失败时明确使用本地生成文案；AI 请求只含所选范围统计、笔记名与已有摘要片段，不发送笔记正文。
- **时间线记录右键删除**：回顾时间线卡片右键打开菜单，选择「删除记录」并确认后，从对应压缩月片中永久移除该条记录；只删这一条，不改来源笔记、本地待记录或其它记录，并同步刷新目标哈希。旧 Markdown 回退记录只读、菜单项禁用。
- **回顾卡片点击行为**：不再跳转到记录月片。摘要被截断或已展开时，点击卡片空白处可展开/收起长摘要；短摘要卡片点击无动作。时间标签不再是链接。
- **复合拓展名识别**：`.mtn.md`、`.excalidraw.md` 等多点拓展名会作为独立拓展名列出和匹配；未显式配置时先沿用 `.md` 的包含状态，显式排除（如排除 `.mtn.md`）只影响对应复合类型。
- **跨平台原生 Markdown 导出**：命令「导出记录为 Markdown」、回顾顶部「导出记录」、回顾空状态「导出记录」、记录面板「导出本月记录」与设置页快捷入口。支持仅本月/全部记录；通过 Obsidian Vault API 写入仓库内 `Record My Learning Export/YYYY-MM.md`，**桌面端与移动端均可用**，不再使用任何 Node.js 文件系统 API。导出内容中的方括号会转义为字面文本（`\[\[…\]\]`），因此不会创建 Obsidian 链接；导出文件夹自动排除在记录范围之外，也不会触发待记录 diff。导出格式为 `## YYYY-MM-DD` 标题 + 单行记录（来源引用、字数、三色比例条、摘要、状态标记、`%% ncl:… %%`）。
- **来源重命名跟随**：文件或文件夹重命名、移动时，插件同步更新受影响月片中的 `sourcePath`/`sourceName`，并保留失败重试队列 `local/rename-patches.json`；不依赖 Obsidian 内部链接机制。
- **设置与命令**：设置仍为 12 个字段；命令仍为 7 个，原 `open-current-period-note`（打开当前周期记录笔记）已被 `export-records-markdown`（导出记录为 Markdown）替换。
- **合规与兼容性**：`minAppVersion` 为 `1.11.5`；`isDesktopOnly: false`（全量使用 Obsidian/Web API）；API Key 仅保存在 Obsidian SecretStorage（1.11.5+ 加密落盘），不再回退到明文 `local/secrets.json`；插件清单描述改为英文并以句点结尾；新增官方 ESLint 配置、第三方许可证声明、发布工作流与构建溯源证明。
- **版本元数据**：`manifest.json` / `package.json` / `package-lock.json` 根版本 / `versions.json`（新增 `"2.0.0": "1.11.5"`）/ esbuild banner / 文档同步至 v2.0.0。

> `docs/images/` 中的截图仍是 v1.2 期间的旧界面/旧格式，不是 v2.0.0 界面，待重拍。

## 快速入口

- **文档总索引**：[docs/index.md](docs/index.md)
- **使用手册**：[docs/guide.md](docs/guide.md)
- **设计说明**：[docs/DESIGN.md](docs/DESIGN.md)
- **更新日志**：[CHANGELOG.md](CHANGELOG.md)（不随安装包分发）
- **第三方许可证**：[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)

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

1. 从 GitHub Release（tag 必须与 `manifest.json` 的 `version` 完全一致，v2.0.0 为 `2.0.0`）下载 `main.js`、`manifest.json`、`styles.css`。
2. 把三者复制到 `<你的仓库>/.obsidian/plugins/record-my-learning/`。
3. 重启 Obsidian 或重新加载仓库，在「设置 → 第三方插件」启用「Record My Learning」。
4. 打开「设置 → Record My Learning」确认记录根目录与记录范围；旧版 `YYYY-MM.md` 会在工作区就绪后自动迁移并归档。

社区插件目录审核通过后，也可以直接在 Obsidian 的「设置 → 第三方插件 → 浏览」搜索 **Record My Learning** 安装。

## 数据、网络与隐私披露

- **网络访问（可选，默认关闭）**：只有启用「AI 总结与回顾寄语」并配置了 Base URL 与模型后，插件才会向你指定的 OpenAI 兼容 Chat Completions 接口发起请求；设置页的 OpenAI / DeepSeek / 本机 Ollama 只是快捷预设，插件没有内置服务端。AI 摘要请求包含笔记名、变更统计与截断后的 diff 片段；回顾寄语请求包含所选范围统计、最多 4 篇笔记名与最多 4 条已有摘要片段，不包含笔记正文；API Key 放在 `Authorization: Bearer` 头中发送到同一接口。未启用、未配置或失败时使用明确标注的本地生成文案。无遥测、统计、广告、远程日志或自动更新。
- **API Key**：保存在 Obsidian 的 SecretStorage（1.11.5+ 加密落盘），按设备保存，不写入 `data.json`、`local/` 或随仓库同步。
- **仓库外文件访问**：无。插件仅通过 Obsidian Vault / Adapter API 读写当前仓库内的文件（含插件 `local/` 与 `Record My Learning Export` 文件夹），不访问仓库外路径。
- **同步边界**：待记录、目标哈希、运行状态、重命名重试队列与回顾寄语缓存保存在插件 `local/`，不随 Obsidian Sync 同步；记录月片 `<记录根目录>/YYYY-MM.ncl.json.gz` 随仓库同步；`data.json` 只存跨设备共用设置。压缩文件本身不加密，敏感度与旧月记相同。真实双端 Obsidian Sync 验收尚未执行，本文不宣称已通过 Sync 兼容认证；请先用仓库副本验证。
- **导出**：通过 Vault API 写入仓库内 `Record My Learning Export/YYYY-MM.md`；方括号转义为字面文本，不创建 Obsidian 链接；导出文件夹自动排除在记录范围之外。
- **费用**：插件免费且采用 MIT 许可证；核心功能不收费。可选 AI 功能只连接你自行选择的第三方接口，该接口可能收费。

## 项目结构

```text
.
├── manifest.json              # Obsidian 插件清单（id=record-my-learning，name=Record My Learning，v2.0.0）
├── README.md / README.zh-CN.md
├── THIRD_PARTY_NOTICES.md     # 打包依赖的许可证声明（同时写入 main.js banner）
├── eslint.config.mjs          # 官方 eslint-plugin-obsidianmd 推荐配置
├── .github/workflows/release.yml
├── src/
│   ├── core/record-store.ts   # 压缩月片格式、gzip 编解码、校验、并集与来源重命名
│   ├── core/record-migrate.ts # 旧 YYYY-MM.md 记录提取与迁移
│   ├── core/record-export.ts  # 导出为现行 Markdown 格式（方括号转义）
│   ├── core/ledger.ts         # 捕获、提交、冲突、迁移、重命名重试
│   ├── core/record-history.ts # 回顾模型（支持压缩月片与旧 Markdown 回退）
│   ├── core/review-motto.ts   # 回顾寄语事实摘要、周缓存与生成协调
│   ├── ui/review-view.ts      # 回顾视图（直接读取月片、卡片长摘要展开、右键删除菜单）
│   ├── ui/export-modal.ts     # Markdown 导出弹窗（仓库内固定导出文件夹）
│   ├── ui/ratio-bar.ts / dom.ts # DOM 安全构建辅助
│   └── ui/record-panel-view.ts / settings-tab.ts / modals.ts
├── tests/                     # Vitest 测试（20 个文件、349 个用例）
├── docs/                      # guide / DESIGN / index / PLAN / images
├── main.js                    # 构建产物（不提交，由发布包/Release 分发）
└── release/                   # 本地产物：record-my-learning-2.0.0.zip、SHA256SUMS.txt
```

## 开发与验证

```powershell
npm ci
npm run lint       # 官方 eslint-plugin-obsidianmd 推荐配置
npm run typecheck
npm test
npm run build      # 输出根目录 main.js（CRLF + 许可证 banner）
npm run package    # 构建并生成 release/record-my-learning-2.0.0.zip
```

当前验证状态（2026-12-30）：

- 类型检查：`tsc --noEmit` 0 错误；官方 ESLint 推荐配置：0 error、1 条非阻断建议（未采用 1.13+ 声明式设置搜索）；自动化测试：**20 个测试文件、349 个用例全部通过**（新增 `tests/record-export.test.ts` 覆盖导出转义、导出目录自动排除与自定义配置目录）。
- 真实 Obsidian 隔离测试结果见 [CHANGELOG.md](CHANGELOG.md) 与 [docs/guide.md](docs/guide.md)「验证记录」；未执行的验收项会在那里明确标注。
- 真实双端 Obsidian Sync、真实第三方 AI、移动端实机与最低版本 1.11.5 实机未验证；`docs/images/` 仍为旧图。

## 许可证

[MIT](LICENSE) © 2026 Meng Yi

Record My Learning 是独立的社区插件，与 Obsidian 官方无隶属或背书关系。
