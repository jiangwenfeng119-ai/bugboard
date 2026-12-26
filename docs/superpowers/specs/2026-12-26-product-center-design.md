# 产品中心 — Design

日期：2026-12-26
状态：待评审。方向已确认：方案 B「知识汇编 + 轻量结构化」；「已确认的做法」改为从已确认报障实时生成，不再追加进手册正文。按 P0、P1、P2 分步实施，每一步可独立上线。

做成产品中心，不是新建一套 Wiki。数据仍然只有一处来源：报障、手册、决定、项目资料、文档、功能地图、代码图谱、测试和问答。本设计只做三件事：把这些已有资产汇总到一个只读的「产品」页面；把埋在自由文本里的环境信息变成结构化的环境卡；把问答里已经答清的内容沉淀成可检索、带来源的知识条目。

不改状态机、确认权、叫醒条件、发布流程和权限模型。不把「工作」从项目默认首页挪走。

## 现状与问题

| 现状 | 位置 | 问题 |
|---|---|---|
| 项目分区顺序：工作、报障、测试、走查、汇总、手册、成员、变更 | [`ProjectTabs.tsx`](../../../src/app/projects/[id]/ProjectTabs.tsx) | 环境、负责人、文档都在标题旁的「详情」弹窗；功能地图、代码图谱、未实现功能在「手册」。看全一个产品要开四个地方 |
| 环境只有 `dev_url`、`test_url`、`prod_url`、`verify_env` 四个字段 | [`project-profile.ts`](../../../src/lib/project-profile.ts) | 真实项目是三层环境（开发 / 本地彩排 / 生产彩排），还有分支规则和「连哪个地址查哪个库」。只能写进 `agent_notes` 自由文本，提示词整段照贴 |
| 确认已修复时把「现在的表现」追加进手册 `usage`；发布成功时追加进 `release_notes`；点可以做或不做时追加进 `boundaries` | [`services.ts`](../../../src/lib/services.ts)、[`release.ts`](../../../src/lib/release.ts)、[`handbook.ts`](../../../src/lib/handbook.ts) | 手写正文和自动条目共用同一段字数上限。生产库里 BRANDO 的 `usage` 7621 / 8000、ZXSOC 7915 / 8000；ZXSOC 的 `release_notes` 3716 / 4000、`boundaries` 2850 / 4000。再确认几批就会丢最早的条目，且自动条目挤占人手写的空间 |
| 代码图谱是 Graphify 的节点边报告，手册页把整份报告正文直接渲染，问答提示词只摘 1500 字 | [`code-graph-store.ts`](../../../src/lib/code-graph-store.ts)、[`code-graph-text.ts`](../../../src/lib/code-graph-text.ts) | 报告和「功能 ↔ 模块 ↔ 文件 ↔ 报障 ↔ 决定 ↔ 测试步骤」之间没有关联；「God Nodes」其实是模块清单的现成素材 |
| 问答「已经有了」的回答写清了现在代码里怎么判、入口在哪，但只存在 `ask_runs` 里当缓存 | [`ask-store.ts`](../../../src/lib/ask-store.ts) | 换个问法又要重查；手册页只展示「最近被判断为还没有的功能」，已答清的内容没有出口 |
| 上传的设计稿和需求文档只有 `.md` / `.txt` 会被摘进问答提示词 | [`ask-store.ts`](../../../src/lib/ask-store.ts) 的 `projectDocumentExcerpt` | 生产里已上传的 `README.md` 等 `.md` 正常，但 `.docx` / `.pdf` 读不到；文档清单只在「详情」弹窗里 |
| 问答提示词全量拼接 `agent_notes` + 手册四节 + 30 条决定 + 功能地图 6000 字 + 图谱摘要 + 文档 8000 字 + 20 张未关闭报障 | [`ask-core.ts`](../../../src/lib/ask-core.ts) | 知识一多就靠截断，没有按问题选相关条目 |

## 信息架构

项目分区顺序不变，只把「手册」改名为 **产品**（`/projects/:id/handbook` 路由保留，`/map` 继续重定向到这里，不新增分区）。

页面顶部是一条**新鲜度条**，回答「这份产品资料现在可不可信」：

- 源码镜像 `head_sha` 与代码图谱 `mirror_sha` 一致，或不一致时写出两边前 8 位（复用现有手册页那句）。
- 有代码仓但没有镜像，或镜像超过 3 天未更新（复用 `mirrorNotice`）。
- 有文档但没有任何 `.md` / `.txt` 可被问答读取。
- 手册接近字数上限（达到上限的 90%）。
- 历史自动条目已迁出到知识条目（只在迁移后第一次打开时出现一条说明，之后不再显示）。

页面主体从上到下四组。只有带「编辑」的块对账号管理员可写；其余一律只读，链接链到原处。

### 1. 项目概况

名称、缩写、说明、Logo、产品经理、体验官、技术栈、代码仓、默认分支、数据更新时间。右上角「编辑资料」直接复用现有 `ProjectProfileDialog`（只读视图）的入口；本页不另做编辑表单。

### 2. 环境

环境卡列表（见下文「环境卡」）。默认验收环境所在的卡高亮，并标明「默认验收」。设计稿、需求文档从「详情」弹窗也列在这里：链接和已上传文件都能直接打开。旧字段 `dev_url`、`test_url`、`prod_url`、`verify_env` 在迁移完成后只作为迁移来源，不再在「编辑资料」弹窗里显示。

### 3. 知识

顺序固定：

1. **现在怎么用**：手写正文，沿用 `usage`，上限仍为 8000 字，但不再混入任何自动条目。
2. **已确认的做法**：从已确认报障实时生成，只读，按确认时间新到旧，最多展示 100 条，每条可点进原报障。格式沿用 `confirmedMemoryLine`：`日期 编号 标题：现在的表现`。超过 100 条时写「更早的已确认做法在报障列表里按已确认筛选」。
3. **知识条目**：新增。分类、标题、正文（Markdown）、来源、关联文件。可按分类筛选、按关键词搜索。账号管理员可新增、编辑、删除；在问答卡片上可一键「存为知识」。
4. **产品决定**：现有只读列表不变，仍按时间新到旧，可点进原报障。
5. **给 Agent 的边界**：手写正文，沿用 `boundaries`，上限 4000 字，不再混入「## 产品已经点过的」自动块（决定已在第 4 块完整展示）。
6. **验收与上线**：手写正文，沿用 `release_notes`，本步不改它和「## 已发布」的自动追加。

### 4. 产品结构与质量

- **功能地图**：现有 `FeatureMapBody` 和刷新按钮不变。
- **代码图谱**：摘要头（基于哪个提交、节点边数、是否落后于镜像）、打开交互图谱的链接、刷新按钮不变。报告正文默认折叠，只展开「Summary」「God Nodes」「Surprising Connections」三节（复用 `reportExcerpt`），完整报告通过「展开全文」查看，避免 15 万字节直接铺满页面。
- **测试手册摘要**：流程数和步骤数，链接到「测试」页。没有流程时不显示这一块。
- **最近被判断为还没有的功能**：现有 `listAskGaps` 不变。

## 数据

新表放进 [`src/lib/db.ts`](../../../src/lib/db.ts) 的 `SCHEMA`，用 `CREATE TABLE IF NOT EXISTS`。启动时现有库会补上。不改 `projects` 已有列。

```text
project_environments (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('dev','test','prod','other')),
  url TEXT NOT NULL DEFAULT '',
  how_to_verify TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  owner TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0,
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
)

CREATE INDEX idx_project_environments_project ON project_environments(project_id, position, id)

project_knowledge (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK(category IN ('concept','flow','rule','boundary','faq','history')),
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  source_kind TEXT NOT NULL CHECK(source_kind IN ('manual','ask_run','bug','decision')),
  source_id INTEGER,
  source_label TEXT NOT NULL DEFAULT '',
  file_refs TEXT NOT NULL DEFAULT '[]',
  actor_type TEXT CHECK(actor_type IS NULL OR actor_type IN ('user','api_key')),
  actor_id INTEGER,
  actor_label TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
)

CREATE INDEX idx_project_knowledge_project ON project_knowledge(project_id, category, id)
```

分类中文名固定：`concept` 概念、`flow` 流程与做法、`rule` 规则、`boundary` 边界、`faq` 常见问题、`history` 历史记录。`history` 只由迁移写入，页面默认可以筛出来，用户不能手选新建这一分类。

### 环境卡

- 每个项目最多 20 张。`name` 1–40 字；`url` 最长 500，只接受 `http://` 或 `https://`；`how_to_verify` 和 `notes` 各最长 1000 字；`owner` 最长 80 字。
- `how_to_verify` 写「怎么连、怎么验」，`notes` 写「查哪个库、要不要重建、别动哪个栈」这类提醒。不要写密码、Token 或密钥，提示文案与 `agent_notes` 相同。
- 同一项目最多一张 `is_default = 1`。设置新默认时同一事务里清掉旧的。
- 「默认验收环境」的含义不变：Agent 复现和验收优先打开这张卡片；没有默认卡时退回到按 `kind` 取 `test`，再取 `dev`。

### 环境迁移

一次性、幂等，在 `migrateSchema` 里用一个 `meta` 键 `env_migrated_v1` 记录是否已跑：

1. 项目如果已经有 `project_environments` 行，跳过。
2. 按 `dev_url`、`test_url`、`prod_url` 分别建卡，名称「开发环境」「测试环境」「生产环境」，`kind` 分别为 `dev`、`test`、`prod`，`url` 填原值。为空的地址不建卡。
3. `verify_env` 非空时，把 `kind` 对得上的那张卡标记 `is_default`。
4. 不删除 `projects` 上的旧列，旧列不再作为环境来源。
5. `PATCH /api/projects/:id`（网页编辑资料和 MCP `update_project_docs` 都走这一条）收到 `dev_url`、`test_url`、`prod_url` 时，在更新项目行的同一事务里同时更新 `kind` 对得上的那张环境卡（没有则新建，空字符串删掉对应卡）；收到 `verify_env` 时同步改默认卡（空字符串清空所有默认）。响应里 `environments` 随之变化。`ProjectProfileDialog` 的只读视图和编辑表单都不再显示环境分组和默认验收环境下拉框；`PROFILE_GROUPS` 去掉「环境」组，`PROFILE_FIELDS` 保留字段定义供接口校验兼容，标注为旧字段。[`CreateProjectForm.tsx`](../../../src/app/projects/CreateProjectForm.tsx) 的新建表单同样去掉「环境」组和默认验收环境下拉框（新建项目不建环境卡）。

### 自动条目迁出

同样用 `meta` 键 `handbook_memory_migrated_v1`，一次性、幂等：

1. 在 [`handbook-memory.ts`](../../../src/lib/handbook-memory.ts) 新增导出 `stripHandbookSection(text, heading): { body: string; section: string }`：`section` 是该标题块里的 `- ` 行（原顺序），`body` 是删掉该标题块（标题行到下一个非列表行之前）后的正文，其余手写正文逐字保留，只修剪首尾空白。`splitSection` 是内部函数，不导出。
2. 对每个项目的 `project_handbooks.usage`：调用 `stripHandbookSection(usage, '## 已确认的做法')`。`section` 非空时，把 `- ` 行按原顺序累加成若干条知识条目，每条正文不超过 3500 字（累加会超过时另起一条，单行本身超过 3500 字则截到 3500），标题为 `历史已确认的做法（1）`、`（2）`……，`category = 'history'`，`source_kind = 'manual'`，`source_label = '从手册自动迁出'`，`actor_type = null`，`actor_id = null`，`actor_label = '系统'`；`section` 为空时不建条目，只删块。
3. 对每个项目的 `boundaries`：调用 `stripHandbookSection(boundaries, '## 产品已经点过的')`，用返回的 `body` 覆盖原值，不迁成知识条目（同一批决定的完整信息已经在 `project_decisions`，页面和提示词都读那张表）。
4. `release_notes` 里的 `## 已发布` 本步不动。
5. `usage` 或 `boundaries` 内容有变化时，`updated_at` 更新为迁移时间；两个值都没有变化的项目不写库。

### 停止自动追加

- `confirm_fix` 成功时不再调用 `appendProjectMemory(..., "usage", ...)`。`services.ts` 里那一段删除。`appendProjectMemory` 的 `usage` 分支仍保留给历史调用和测试，不再有生产调用点。
- `recordProductDecision` 成功时不再调用 `appendDecisionBoundary`。`appendDecisionBoundary` 和 `DECISION_HEADING` 一并删除；`decisionBoundaryLine` 仍被已有测试引用时保留，否则一并删除。旧测试相应更新。
- `release.ts` 的 `rememberRelease` 和 `appendProjectMemory(..., "release_notes", ...)` 不变。

### 已确认的做法

新增 [`src/lib/confirmed-practices.ts`](../../../src/lib/confirmed-practices.ts)（或放进 `handbook.ts`，按实现时文件大小决定），导出：

```text
type ConfirmedPractice = {
  bug_id: number
  public_id: string
  title: string
  behavior: string       // 提交修复说明里「现在的表现」那一节，压成一行
  confirmed_at: string
  line: string           // 复用 confirmedMemoryLine 的格式
}

listConfirmedPractices(projectId, limit = 100): ConfirmedPractice[]
```

查询：取 `bugs` 中 `status = 'confirmed'`（`acknowledged` 不算）的单，按最近一条进入 `confirmed` 的事件时间新到旧排序。每条单取最近一次 `to_status = 'ready_to_release'` 且 `kind = 'transition'` 的说明，用 `markdownSection(note, "现在的表现")` 取行为；取不到时 `behavior` 为空，`line` 只到标题。`confirmed_at` 用进入 `confirmed` 的事件时间。删除报障后这一条自然消失，无需另外清理。

## 问答沉淀知识条目

### 谁可以

- 读知识条目：能打开项目的人。
- 新增、修改、删除环境卡、知识条目和手册正文：需要 `handbook.edit` 权限（账号管理员），与现有改手册的人相同。项目管理员、普通成员、用户级和管理员级 API Key 都不能写。
- 「存为知识」按钮只对账号管理员显示。

### 从问答创建

在「问问项目助理」的每一条已完成回答下方（只对账号管理员）显示「存为知识」。点击后弹出一个确认弹窗，预填三项，可改，确认后保存：

- 分类：默认 `faq`。
- 标题：默认本次问题，截到 120 字。
- 正文：默认该回答去掉最后一行 `判断：…` 后的全文，截到 4000 字（超限在弹窗里提示，不静默截断保存）。

说明行写明「来源：问答 #<runId> · 当前账号」。

`POST /api/projects/:id/knowledge` 接受两种正文：

1. 完整字段 `{ category, title, body }` 加可选来源 `{ sourceKind, sourceId }`，来自产品页的手写新增或问答弹窗确认后的提交。省略来源时为手写新增（`manual`）。带了 `sourceKind = 'ask_run'` 时必须同时给 `sourceId`，且这一行 `ask_runs` 必须属于本项目且 `status = 'done'`；`source_label` 由服务端写成 `问答 #` + `sourceId`。其他 `sourceKind`（`bug`、`decision`）接受，`source_label` 客户端可传，省略时由服务端按 `sourceId` 查报障编号或决定编号生成，查不到时写空字符串。
2. `{ fromAskRunId }`：服务端自己读取 `ask_runs` 里这一行（必须是本项目且 `status = 'done'`），按上面的规则生成默认分类、标题、正文和来源；不接受客户端传来的标题或正文，传了也忽略。这一行不存在、不属于本项目、未答完或已失败时 400「这次问答还没有回答」。

两种方式都在同一事务里写一行 `project_knowledge`，`actor_*` 记当前身份。同一 `run_id` 可以存多次（不同标题），不做唯一约束。

`file_refs`：服务端从最终正文用 `answerPieces` 同一套路径正则抽出，去掉重复，最多 20 个，只保留长度 ≤ 180 且不含 `..` 的项。

### 手写维护

产品页「知识条目」块右上角给账号管理员「新增知识」。表单字段：分类（五选一，不含历史记录）、标题（必填，1–120 字）、正文（Markdown，可选，≤4000 字）。保存后写入，`source_kind = 'manual'`，`source_id = null`，`source_label = ''`。编辑可改分类、标题、正文；来源字段不改。删除直接删行，不保留历史。

字数按字符串长度，服务端校验，错误文案：「标题必填」「标题不能超过 120 字」「正文不能超过 4000 字」「分类无效」。

## 接口

### 读

- `GET /api/projects/:id/product`：产品页一次取齐的只读数据，供网页和 Agent 共用。能打开项目的人都能调。返回：

```text
{
  profile: { ...ProjectProfile 字段 },
  environments: Environment[],
  documents: ProjectDocument[],
  handbook: {
    usage, boundaries, release_notes,
    decisions: Decision[],
    confirmedPractices: ConfirmedPractice[]
  },
  knowledge: Knowledge[],
  featureMap: { updatedAt } | null,
  codeGraph: { sha, mirrorSha, nodes, edges, hasHtml, updatedAt } | null,
  askGaps: { question, count }[],
  freshness: { staleNotes: string[] }
}
```

`GET /api/projects` 和 `GET /api/projects/:id` 的 `handbook` 保持现有字段（`usage`、`boundaries`、`release_notes`、`decisions`），不塞全文；新增 `environments: { id, name, kind, url, is_default }[]`（初版给列表够用，不含 `notes` 全文）和 `knowledgeCount`。

- `GET /api/projects/:id/knowledge`：能打开项目的人。查询 `category` 可选，`q` 可选（标题和正文做大小写不敏感的 `LIKE`，转义 `%` 和 `_`）。返回 `{ knowledge, environments }`，按分类固定顺序再按 `id` 升序。

### 写

| 方法 | 路径 | 谁 | 说明 |
|---|---|---|---|
| `POST` | `/api/projects/:id/environments` | `handbook.edit` | 新增环境卡。正文 `name`、`kind`、`url`、`how_to_verify`、`notes`、`owner`、`is_default` |
| `PATCH` | `/api/projects/:id/environments/:envId` | `handbook.edit` | 只改传入字段 |
| `DELETE` | `/api/projects/:id/environments/:envId` | `handbook.edit` | 删卡。删的是默认卡时，默认状态留空，不自动指定另一张 |
| `POST` | `/api/projects/:id/knowledge` | `handbook.edit` | 新增知识条目，见「从问答创建」两种正文 |
| `PATCH` | `/api/projects/:id/knowledge/:knowledgeId` | `handbook.edit` | 改 `category`、`title`、`body` |
| `DELETE` | `/api/projects/:id/knowledge/:knowledgeId` | `handbook.edit` | 删除 |

成功分别返回 `{ environment }`、`{ environments }` 或 `{ knowledge }`（新增/修改返回这条，删除返回剩余全部）。项目不存在、环境卡或知识条目不属于该项目时，与现有接口一样返回「项目不存在」「环境卡不存在」「知识条目不存在」。

`PATCH /api/projects/:id/handbook` 不变。

### MCP

- 新增 `get_project_knowledge`：参数 `projectId`，可选 `category`、`q`。返回 `GET /api/projects/:id/knowledge` 的内容加 `usage`、`boundaries`、`release_notes`、`decisions`。工具说明写明「只读。环境以环境卡为准」。
- `list_projects` 的工具说明加上 `environments`（每张卡只有 `name`、`kind`、`url`、`is_default`，不含说明全文）。
- 不新增写环境卡、写知识条目的 MCP 工具。Agent 只读。

## 问答与 Agent 提示词怎么读

### 问答

[`buildAskPrompt`](../../../src/lib/ask-core.ts) 增加可选的 `environments`、`confirmedPractices`、`knowledge`。全部为空，且手册四节与决定也为空时，输出与现在逐字相同。

顺序：现有「项目说明」之后仍按手册段落（`usage`、`boundaries`、决定、`release_notes`），然后插入：

1. `environments` 非空：`项目环境（以环境卡为准，agent_notes 里冲突的说法以这里为准）：` 每张卡三行以内：`- 名称（kind，默认验收）：url`，`how_to_verify` 非空接 `怎么验：…`，`notes` 非空接 `注意：…`。每张卡合计截到 500 字。没有 URL 的卡只写名称和说明。
2. `confirmedPractices` 非空：先写 `已确认的做法（由已验收报障汇总，同一功能以最新一条为准，原文在项目「产品」页）：`，最多 40 条，每行一条 `日期 编号 标题：现在的表现`，行为超过 160 字截到 160 字；超过 40 条时末行写 `更早的在项目「产品」页。`。整段不超过 4000 字，超出从后面截条。
3. `knowledge` 非空：按问题和 `askSearchTerms` 同口径的关键词打分选条目，不用全量。打分：标题命中任一词 +3，正文命中 +1（同一词只计一次）；分类为 `concept`、`rule`、`boundary` 加权 +1。取分数大于 0 的前 8 条，按分数降序、同分按 `updated_at` 新到旧；没命中任何词的条目不带。每条的格式：`「标题」（分类）：正文摘录`，正文摘录最多 500 字，整段不超过 3500 字。至少有一条命中时才写段首 `项目知识（只作对照，与代码冲突时以代码为准）：`。问题很短、一个词都没命中时不带这一段。

`buildAskPrompt` 里 `usage` 非空时「功能入口以手册现在怎么用为准」那句保持。`codeGraph` 仍是 1500 字摘要。`documents`、`featureMap` 预算不变。

`startAsk` 调用处读出环境卡、已确认做法前 100 条（提示词内再截 40 条）和全部知识条目的轻量投影（`id`、`category`、`title`、`body`、`updated_at`），传入 `buildAskPrompt`。知识条目很多时，只在内存里选，不把全文拼进未命中的段。

### 修复、发布、测试提示词

只改 [`agent-prompts.ts`](../../../src/lib/agent-prompts.ts) 当前生效的管理员级提示词和用户级提示词各一句，并按 [`agent-prompt-history.ts`](../../../src/lib/agent-prompt-history.ts) 现有做法各冻结上一版、留下新版本；历史版本正文不改：

- 环境以 `list_projects` 返回的 `environments` 为准；`agent_notes` 仍管启动、测试命令和账号向谁要。`environments` 为空时才按原来的 `dev_url`、`test_url`、`prod_url`、`verify_env` 取。
- 需要产品背景时读 `get_project_knowledge`；知识条目冲突时以代码和当前界面为准，并指出冲突。

[`release.ts`](../../../src/lib/release.ts) 在求验收地址时，改为先取 `project_environments` 里 `is_default = 1` 的卡的 `url`，没有时按 `kind` 取 `test`、再取 `dev`，都没有再回退到旧的 `verify_env` / `test_url` / `dev_url` 字段；发布提示词文字不改。`buildWakePrompt` 不改，仍只贴产品决定。

## 页面组件

- [`src/app/projects/[id]/handbook/page.tsx`](../../../src/app/projects/[id]/handbook/page.tsx)：改为读 `product` 聚合数据，按四组重排；`HandbookSection` 保留给三节手写正文；`FeatureMapBody`、`RefreshFeatureMap`、`RefreshCodeGraph` 保留。
- 新增 `ProductFreshness.tsx`（新鲜度条）、`EnvironmentCards.tsx`（展示与账号管理员的新增/编辑/删除，客户端组件）、`KnowledgeList.tsx`（分类筛选、搜索、编辑/删除弹窗）、`ConfirmedPracticesList.tsx`、`ProductOverview.tsx`。
- [`AskBeforeReport.tsx`](../../../src/app/projects/[id]/bugs/AskBeforeReport.tsx)：新增 `canSaveKnowledge` 属性（由 `bugs/page.tsx` 用 `hasPermission(identity, "handbook.edit")` 计算后经 `NewBugPanel` 传入）；每条已完成回答下方显示「存为知识」并弹确认窗。提示文案与现有「明确了去报障」等按钮同级，用现有的次按钮样式。
- [`ProjectTabs.tsx`](../../../src/app/projects/[id]/ProjectTabs.tsx)：标签文字「手册」改「产品」，`href` 和匹配规则不变，图标沿用 `IconPencil`（或实现时换现有图标中更贴切的一个，不新增图标库）。
- 不改「工作」默认首页，不改项目列表。

## 文档

- [`docs/api.md`](../../api.md)：补 `GET /api/projects/:id/product`、`GET /api/projects/:id/knowledge`、环境卡和知识条目的写接口；`GET /api/projects`、`GET /api/projects/:id` 的 `handbook` 说明仍准确，补 `environments` 和 `knowledgeCount`。
- [`docs/mcp-examples.md`](../../mcp-examples.md)：加 `get_project_knowledge`，`list_projects` 注明含 `environments`。
- [`README.md`](../../../README.md) 和 [`docs/user-manual.md`](../../user-manual.md)：分区「手册」改「产品」；写明环境卡、知识条目、「存为知识」、已确认的做法改为自动汇总不占手册字数、`agent_notes` 仍管测试命令和启动；谁能改。
- [`PRODUCT.md`](../../../PRODUCT.md)：Operating Context 的分区名称与 Capabilities 补环境卡和知识条目一句。
- [`CHANGELOG.md`](../../../CHANGELOG.md)：按 P0、P1、P2 各自上线时各记一条。

## 分阶段范围

### P0 只读汇编（先上线，不改表、不改数据、不改提示词）

- 标签改名「产品」；页面按四组重排。
- 概况、文档、环境（此步仍读旧的三个地址字段和 `verify_env`，只读卡片）、现在怎么用（`usage` 原样展示，自动块仍在正文里）、决定、边界（`boundaries` 原样展示）、验收上线（`release_notes` 原样展示）、功能地图、代码图谱（正文折叠为三节摘要 + 展开全文）、测试摘要、未实现功能。
- 不显示「已确认的做法」独立列表和「知识条目」块（P1 才有）。
- 新鲜度条。

### P1 结构化与沉淀

- `project_environments`、`project_knowledge` 两张表和迁移。
- 停止 `confirm_fix` 往 `usage` 追加；停止 `recordProductDecision` 往 `boundaries` 追加；迁出旧自动块。
- 环境卡读写、知识条目读写、问答「存为知识」。
- `GET /api/projects/:id/product`、`GET /api/projects/:id/knowledge`、MCP `get_project_knowledge`、`list_projects` 的 `environments`。
- 问答提示词接环境卡、已确认的做法、知识条目选段；管理员级 / 用户级提示词读环境卡的说明。

### P2 关联与检索（可后做）

- 知识条目的 `file_refs` 在产品页显示为 GitHub 链接（沿用 `githubBlobBase`），并在代码图谱摘要头显示「与这些知识条目相关」的反向列表。
- 知识条目反向链到来源问答（管理后台问答页一条「已被存为知识」）、来源报障。
- 产品页搜索框一次搜知识条目、决定、手写正文和报障标题（只做 `LIKE`，不做索引表）。
- 上传 `.docx` / `.pdf` 文档的正文抽取进入 `projectDocumentExcerpt`（`.docx` 复用 `mcp/docx.ts` 的解析思路，`.pdf` 需要新依赖时另行确认）。
- 若「验收与上线」也逼近上限，用与「已确认的做法」相同的办法把「已发布」改为查询生成。

## 测试

### P0

- 产品页渲染四组内容；没有图谱、没有测试流程、没有未实现功能时不显示对应块。
- 标签文字是「产品」，路径仍是 `/projects/:id/handbook`；`/projects/:id/map` 仍重定向到产品页。
- 图谱正文默认只显示三节摘要，完整报告仍可展开。

### P1

- 迁移（临时库，手工构造旧数据）：
  - 有 `dev_url` / `test_url` / `prod_url` 且有 `verify_env = 'test'` 的项目建出三张卡，`test` 卡 `is_default = 1`。
  - 只有 `dev_url` 的项目只建一张卡，没有默认卡。
  - 再跑一次迁移不重复建卡、不改已有卡。
  - `usage` 里「## 已确认的做法」自动块被迁成 `category = 'history'` 的知识条目，手写正文逐字保留，`usage` 变短且不再含该标题；`usage` 超过 3500 字自动块时切成多条。
  - `boundaries` 里「## 产品已经点过的」被删掉，其余手写正文逐字保留。
  - `release_notes` 的「## 已发布」原样保留。
  - 迁移后 `meta` 键存在，再启动不重复执行。
- 停止追加：
  - `confirm_fix` 成功后 `usage` 不增加，`listConfirmedPractices` 返回这张新单，`line` 含「现在的表现」压缩后的文字。
  - `acknowledged` 和 `invalid` 的单不进已确认做法；删除报障后不再出现。
  - 重新确认过（打回后再确认）的单只出现一次，用最新一次确认时间和最新一次提交修复说明。
  - 提交修复说明没有「现在的表现」一节时，`line` 只有日期、编号、标题。
  - 点可以做或不做后 `boundaries` 不增加，决定仍在 `project_decisions` 且页面和提示词照常读得到。
  - 发布成功后 `release_notes` 仍追加「## 已发布」，保持现状。
- 环境卡：
  - 账号管理员可增、改、删；普通成员、项目管理员、用户级和管理员级 Key 被拒「需要管理员权限」。
  - `name` 超 40 字、`how_to_verify` 超 1000 字、`url` 不是 http/https 时 400，文案对应。
  - 设新默认卡会清掉旧的；删默认卡后没有默认卡；第 21 张卡被拒。
  - 删项目后环境卡一并没有。
  - `PATCH /api/projects/:id` 和 MCP `update_project_docs` 传 `test_url` 会更新已存在的 `test` 卡，没有时新建，传空字符串删掉它；传 `verify_env = 'prod'` 会把 `prod` 卡设为默认，传空字符串清空默认。
- 知识条目：
  - 手写新增、编辑、删除；标题为空、标题超 120、正文超 4000、分类 `history` 或未知分类被拒，文案对得上。
  - `fromAskRunId` 创建：正文是回答去掉判断行；标题是问题；来源 `ask_run` 和 `问答 #<id>`；`file_refs` 抽到回答里的路径。
  - 拿别的项目的 `runId`、失败的问答、未回答完的问答，都拒绝且不写行。
  - 普通成员调用写接口被拒；能打开项目的人可以读列表。
  - `GET /api/projects/:id/knowledge?category=rule&q=…` 过滤和搜索正确，`%`、`_` 当普通字符。
  - 删项目后知识条目一并没有。
- 接口：
  - `GET /api/projects/:id/product` 返回四组数据和 `freshness`；无权限时拒绝。
  - `GET /api/projects` 的项目含 `environments`（不含说明全文）和 `knowledgeCount`；`handbook` 形状不变。
  - MCP `get_project_knowledge` 用管理员级和用户级 Key 都能读到；工具目录里有这个工具。
- 提示词（[`tests/ask-core.test.ts`](../../../tests/ask-core.test.ts) 增补）：
  - 环境卡、已确认做法、知识条目都空时，`buildAskPrompt` 与现在逐字相同。
  - 有环境卡时含「以环境卡为准」和卡的名称、URL、默认标记；超过 500 字的卡被截。
  - 有已确认做法时最多 40 条，超过时含「更早的在项目「产品」页。」；整段不超过 4000 字。
  - 知识条目选择：问题含某词时只带命中的条目，带分类、标题和最多 500 字摘录；一条都没命中时不出现「项目知识」段；最多 8 条。
  - `startAsk` 传入的新字段来自 `project_environments`、已确认报障和 `project_knowledge`。
- 当前生效的管理员级和用户级提示词含环境卡优先的说明；历史提示词文件不动。

## 这一步不做

- 新建 Wiki、富文本编辑器、版本历史或多人协同编辑。
- 向量检索、embedding、单独全文索引表；P2 的搜索只用 `LIKE`。
- 自动用 LLM 从报障或代码抽取知识条目或实体关系图。
- 给 Agent 或 API Key 写手册、环境卡、知识条目的工具。
- 新角色、新权限 ID；写权限继续用 `handbook.edit`。
- 把「工作」从项目默认首页挪走；新增独立顶层导航分区。
- 修改状态机、确认权、叫醒条件、发布流程。
- 「验收与上线」里「## 已发布」的自动追加改成查询生成（留到 P2 视情况）。
- 问答按知识条目做自动回答改写或缓存失效策略调整。
