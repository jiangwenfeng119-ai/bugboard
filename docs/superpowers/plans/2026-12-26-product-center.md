# 产品中心 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把每个项目的「手册」升级为只读汇总 + 轻量结构化的「产品中心」，汇总概况、环境卡、知识条目、已确认做法、决定、结构质量数据，并让自动条目不再挤占手写正文。

**Architecture:** 保留 `/projects/:id/handbook` 路由与「工作」默认首页，不新增顶层导航。P0 先做只读汇编（不改表、不改提示词），P1 再建 `project_environments`、`project_knowledge` 两张表与幂等迁移，停止 `confirm_fix` / `recordProductDecision` 向手册正文追加，把环境字段同步为环境卡。P2（关联与检索）留待后续。

**Tech Stack:** Next.js 16 App Router、React 19 客户端组件、better-sqlite3、Vitest、MCP SDK、Zod。

## Global Constraints

- 路由 `/projects/:id/handbook` 保留；`/projects/:id/map` 继续重定向到这里；不把「工作」从默认首页挪走。
- 不新增角色、不新增权限 ID；写环境卡、知识条目、手册正文继续用 `handbook.edit`（账号管理员）。
- 环境卡最多 20 张；`name` 1–40 字；`url` ≤ 500 且仅 `http://` / `https://`；`how_to_verify`、`notes` ≤ 1000；`owner` ≤ 80；同项目最多一张 `is_default = 1`。
- 知识 `title` 1–120 字、`body` ≤ 4000；分类仅 `concept`、`flow`、`rule`、`boundary`、`faq`、`history`，其中 `history` 仅迁移写入。
- 现有接口错误文案保持：「需要管理员权限」「项目不存在」「环境卡不存在」「知识条目不存在」「标题必填」「标题不能超过 120 字」「正文不能超过 4000 字」「分类无效」「这次问答还没有回答」。
- `buildAskPrompt` 在环境卡、已确认做法、知识条目都为空，且手册四节与决定也为空时，输出与现在逐字相同（新增段只在非空时追加）。
- 自动化条目停止追加的范围只包括 `confirm_fix` → `usage` 与 `recordProductDecision` → `boundaries`；`release.ts` 的 `## 已发布` 追加保持不变。
</br>

---

## File Structure

- Modify: `src/app/projects/[id]/ProjectTabs.tsx` — 标签「手册」改「产品」。
- Modify: `src/app/projects/[id]/handbook/page.tsx` — 四组产品页，读取聚合数据。
- Create: `src/app/projects/[id]/handbook/ProductFreshness.tsx` — 新鲜度条。
- Create: `src/app/projects/[id]/handbook/ProductOverview.tsx` — 概况 + 打开资料弹窗。
- Create: `src/app/projects/[id]/handbook/EnvironmentCards.tsx` — 环境卡展示与账号管理员 CRUD。
- Create: `src/app/projects/[id]/handbook/KnowledgeList.tsx` — 知识条目筛选、搜索、CRUD。
- Create: `src/app/projects/[id]/handbook/ConfirmedPracticesList.tsx` — 已确认做法只读列表。
- Modify: `src/app/projects/[id]/handbook/HandbookSection.tsx` — 可带入已迁出自动条目的说明。
- Modify: `src/lib/db.ts` — 新表 DDL、`ensureProductCenterSchema`、两个迁移（`env_migrated_v1`、`handbook_memory_migrated_v1`）。
- Modify: `src/lib/handbook-memory.ts` — 导出 `stripHandbookSection`。
- Modify: `src/lib/handbook.ts` — 停止 `appendDecisionBoundary`；移除 `DECISION_HEADING` 引用。
- Modify: `src/lib/services.ts` — `confirm_fix` 停止追加 usage；`updateProject` 同步旧环境字段到环境卡。
- Create: `src/lib/confirmed-practices.ts` — `listConfirmedPractices`。
- Create: `src/lib/project-environments.ts` — 环境卡 CRUD 与默认卡事务。
- Create: `src/lib/project-knowledge.ts` — 知识条目 CRUD、`fromAskRunId`、`file_refs`、关键词打分选段。
- Create: `src/lib/product-center.ts` — `productOverview` 聚合读取与 freshness 计算。
- Modify: `src/lib/project-profile.ts` — `PROFILE_GROUPS` 去掉「环境」组，字段保留兼容。
- Modify: `src/app/projects/[id]/ProjectProfileDialog.tsx`、`src/app/projects/CreateProjectForm.tsx` — 不再渲染环境分组与默认验收下拉。
- Modify: `src/lib/release.ts` — 验收地址解析优先环境卡。
- Create API: `src/app/api/projects/[id]/product/route.ts`、`environments/route.ts`、`environments/[envId]/route.ts`、`knowledge/route.ts`、`knowledge/[knowledgeId]/route.ts`。
- Modify API: `src/app/api/projects/route.ts`、`src/app/api/projects/[id]/route.ts` — 返回 `environments` 列表与 `knowledgeCount`；PATCH 已通过 `updateProject` 同步环境卡。
- Modify: `src/lib/ask-core.ts` — `buildAskPrompt` 增加环境卡、已确认做法、知识条目段。
- Modify: `src/lib/ask-store.ts` — `startAsk` 读取并传入新字段。
- Modify: `src/app/projects/[id]/bugs/AskBeforeReport.tsx`、`NewBugPanel.tsx`、`bugs/page.tsx` — 「存为知识」按钮与确认弹窗。
- Modify: `mcp/create-server.ts` — 新增 `get_project_knowledge`，更新 `list_projects` 说明。
- Modify: `src/lib/agent-prompts.ts`、`src/lib/agent-prompt-history.ts` — 环境卡优先说明，冻结上一版，新版本 user 14 / admin 26。
- Modify docs: `docs/api.md`、`docs/mcp-examples.md`、`docs/user-manual.md`、`README.md`、`PRODUCT.md`、`CHANGELOG.md`。
- Tests: `tests/product-center-p0.test.ts`、`tests/product-center-p1.test.ts`，并更新 `tests/work-loop.test.ts`、`tests/handbook.test.ts`、`tests/ask-core.test.ts`、`tests/agent-prompts.test.ts`。

---

### Task 1: P0 只读汇编

**Files:**
- Modify: `src/app/projects/[id]/ProjectTabs.tsx`
- Modify: `src/app/projects/[id]/handbook/page.tsx`
- Create: `src/app/projects/[id]/handbook/ProductFreshness.tsx`
- Create: `src/app/projects/[id]/handbook/ProductOverview.tsx`
- Test: `tests/product-center-p0.test.ts`

**Interfaces:**
- Consumes: `getProject`、`profileFromRow`、`listProjectDocuments`、`getHandbook`、`readFeatureMap`、`readCodeGraph`、`listAskGaps`、`listTestFlows`（或等价测试摘要查询）。
- Produces: `ProductFreshness({ notes: string[] })`、`ProductOverview({ projectId, project, profile, hasLogo, updatedAt, canEdit, documents })`。

- [ ] **Step 1: 写 P0 测试**
  - 断言 `ProjectTabs` 标签含「产品」且 href 仍为 `/projects/:id/handbook`。
  - 断言 `page.tsx` 渲染四组标题（项目概况、环境、知识、产品结构与质量），无图谱/无测试流程/无未实现功能时不显示对应块。
  - 断言图谱正文默认只渲染 `reportExcerpt` 三节摘要，完整正文通过 details 展开。

- [ ] **Step 2: 改标签文字**
  - `ProjectTabs.tsx` 第 49 行 `label: "手册"` → `label: "产品"`，图标与路由不变。

- [ ] **Step 3: 新增 `ProductFreshness.tsx`**
  - 读取传入的 `notes: string[]`，非空时渲染一条提示带；空时不渲染。
  - 计算在页面/库中完成（见 Task 5 的 `productCenter` freshness），P0 先用现有数据算：镜像 sha 与图谱 sha 不一致、有仓库无镜像、镜像超 3 天未更新、手册达到 90% 上限、有文档但无 `.md`/`.txt`。

- [ ] **Step 4: 新增 `ProductOverview.tsx`**
  - 客户端组件，展示名称、缩写、说明、Logo、产品经理、体验官、技术栈、代码仓、默认分支、更新时间；右上角「编辑资料」按钮打开 `ProjectProfileDialog` 的只读/编辑入口（复用现有组件）。

- [ ] **Step 5: 重排 `handbook/page.tsx` 为四组**
  1. 项目概况（`ProductOverview`）
  2. 环境（此步读旧的 `dev_url`/`test_url`/`prod_url`/`verify_env` 只读卡片 + 设计稿/需求文档）
  3. 知识：现在怎么用、产品决定、给 Agent 的边界、验收与上线
  4. 产品结构与质量：功能地图、代码图谱（正文用 `<details>` 折叠为 `reportExcerpt` 三节 + 展开全文）、测试手册摘要（有流程时）、`listAskGaps`（非空时）

- [ ] **Step 6: 运行测试并提交**
  - `npx vitest run tests/product-center-p0.test.ts tests/code-graph.test.ts`
  - `git add` 后提交 `feat: product center P0 read-only aggregation`。

---

### Task 2: 数据库表与幂等迁移（P1 基础）

**Files:**
- Modify: `src/lib/db.ts`
- Modify: `src/lib/handbook-memory.ts`
- Test: `tests/product-center-p1.test.ts`

**Interfaces:**
- Produces: `stripHandbookSection(text, heading): { body: string; section: string }`、表 `project_environments`、`project_knowledge`、`meta` 键 `env_migrated_v1`、`handbook_memory_migrated_v1`。

- [ ] **Step 1: 写迁移测试**
  - 临时库手工构造旧项目数据：三环境 + `verify_env='test'` → 三张卡且 test 默认；只有 `dev_url` → 一张卡无默认；重跑迁移不重复。
  - `usage` 含 `## 已确认的做法` 块 → 自动行迁为 `category='history'` 知识条目，手写正文逐字保留，自动块超 3500 字拆多条。
  - `boundaries` 含 `## 产品已经点过的` → 删块保留正文正文；`release_notes` 的 `## 已发布` 原样保留。
  - 再启动不重复执行，`meta` 键存在。

- [ ] **Step 2: 在 `SCHEMA` 加两张表与索引**，按设计文档字段与 CHECK 约束。

- [ ] **Step 3: 实现 `stripHandbookSection`**
  - 返回该标题块里的 `- ` 行（原顺序）和删掉该标题块（标题行到下一个非列表行之前）后的正文，其余手写正文逐字保留，只修剪首尾空白。

- [ ] **Step 4: 实现 `ensureProductCenterSchema(db)`**
  - 在 `migrateSchema` 末尾调用。
  - `env_migrated_v1`：按旧字段建卡，`verify_env` 标记默认；已有环境卡的项目跳过；写 meta。
  - `handbook_memory_migrated_v1`：对 usage/boundaries 调用 `stripHandbookSection` 并迁出；`updated_at` 仅在有变化时写；写 meta。

- [ ] **Step 5: 运行迁移测试并提交**
  - `npx vitest run tests/product-center-p1.test.ts tests/handbook-memory.test.ts`
  - 提交 `feat: product center schema and migrations`。

---

### Task 3: 停止自动追加与已确认做法查询

**Files:**
- Modify: `src/lib/services.ts`
- Modify: `src/lib/handbook.ts`
- Create: `src/lib/confirmed-practices.ts`
- Modify: `tests/work-loop.test.ts`、`tests/handbook.test.ts`
- Test: `tests/product-center-p1.test.ts`

**Interfaces:**
- `listConfirmedPractices(projectId: number, limit = 100): ConfirmedPractice[]`，字段 `bug_id, public_id, title, behavior, confirmed_at, line`。

- [ ] **Step 1: 更新旧测试断言**
  - `work-loop.test.ts` 改为：`confirm_fix` 后 `usage` 不增加且保持手写正文；`listConfirmedPractices` 返回新单且 `line` 含「现在的表现」压缩文字。
  - `handbook.test.ts` 改为：点可以做/不做后 `boundaries` 不增加，决定仍在 `project_decisions`，`buildWakePrompt` 仍读到。
  - `confirm_fix` 测试覆盖：`acknowledged`/`invalid` 不进；删除报障消失；重新确认只出现一次用最新确认时间与最新修复说明；无「现在的表现」时 `line` 只有日期、编号、标题。

- [ ] **Step 2: 删除 `confirm_fix` 追加逻辑**
  - `services.ts` 中 `if (action === "confirm_fix")` 整块删除；保留 `release_notes` 追加不变。

- [ ] **Step 3: 删除边界自动追加**
  - `handbook.ts` 的 `recordProductDecision` 去掉 `appendDecisionBoundary` 调用；删除 `appendDecisionBoundary`、`DECISION_HEADING` 引用；`decisionBoundaryLine` 若无引用一并删除（保留供测试需要的部分）。

- [ ] **Step 4: 实现 `confirmed-practices.ts`**
  - 查 `bugs WHERE project_id = ? AND status = 'confirmed'`；按最近进入 `confirmed` 的 `bug_status_events` 时间倒序；行为取最近一次 `to_status='ready_to_release'` 且 `kind='transition'` 的说明里 `markdownSection(note, "现在的表现")`；复用 `confirmedMemoryLine` 格式。

- [ ] **Step 5: 运行测试并提交**
  - `npx vitest run tests/work-loop.test.ts tests/handbook.test.ts tests/product-center-p1.test.ts`
  - 提交 `feat: stop auto-appending handbook memory and list confirmed practices dynamically`。

---

### Task 4: 环境卡与知识条目领域层

**Files:**
- Create: `src/lib/project-environments.ts`
- Create: `src/lib/project-knowledge.ts`
- Modify: `src/lib/services.ts`（`updateProject` 同步旧字段）
- Modify: `src/lib/project-profile.ts`
- Modify: `src/lib/release.ts`
- Test: `tests/product-center-p1.test.ts`

**Interfaces:**
- `listEnvironments(projectId)`, `createEnvironment(identity, projectId, input)`, `updateEnvironment(identity, projectId, envId, patch)`, `deleteEnvironment(identity, projectId, envId)`, `environmentsByProject(projectIds)`。
- `listKnowledge({ projectId, category?, q? })`, `createKnowledge(identity, projectId, input)`, `updateKnowledge(identity, projectId, knowledgeId, patch)`, `deleteKnowledge(identity, projectId, knowledgeId)`, `knowledgeByProject(projectIds)`。
- `acceptanceUrl(projectId)`（供 `release.ts` 与提示词/页面用）。

- [ ] **Step 1: 环境卡校验与 CRUD**
  - 校验顺序与文案按 Global Constraints；`handbook.edit` 必需；同事务清旧默认；第 21 张报错；删除默认卡不自动指定。

- [ ] **Step 2: `updateProject` 同步旧环境字段**
  - 同一事务中：传 `dev_url`/`test_url`/`prod_url` 时更新/新建/空串删除对应 kind 卡；传 `verify_env` 时改默认卡或清空默认。保留 `projects` 旧列写入以兼容。

- [ ] **Step 3: 知识条目 CRUD、`fromAskRunId`、`file_refs`、打分**
  - `fromAskRunId` 读取 `ask_runs`（属于本项目且 `status='done'`）；正文去判断行、标题截 120、正文截 4000 校验超限；`sourceKind='ask_run'` 时服务端写 `source_label = '问答 #' + id`；`file_refs` 用 `answerPieces` 同款路径正则抽最多 20 且长度 ≤180 不含 `..`。
  - 评分函数 `scoreKnowledgeItem(question, item, terms)` 按设计：标题词 +3、正文词 +1、分类 concept/rule/boundary +1；`selectKnowledgeForAsk` 取分数 >0 前 8，同分按 `updated_at` 新到旧；每条正文摘录 ≤500，整段 ≤3500。

- [ ] **Step 4: `release.ts` 验收地址解析**
  - 优先 `project_environments.is_default=1` 的 url，其次 kind `test`、`dev`，最后回退旧 `verify_env` / `test_url` / `dev_url`。

- [ ] **Step 5: 资料弹窗与新建表单去掉环境组**
  - `PROFILE_GROUPS` 去掉「环境」；`PROFILE_FIELDS` 保留旧字段定义供接口兼容；`ProjectProfileDialog` 和 `CreateProjectForm` 不再渲染环境分组与默认验收下拉。

- [ ] **Step 6: 运行测试并提交**

---

### Task 5: 聚合读取、接口与产品页四组内容

**Files:**
- Create: `src/lib/product-center.ts`
- Create/Modify API 路由
- Create UI 组件
- Modify `handbook/page.tsx`
- Test: `tests/product-center-p1.test.ts`

**Interfaces:**
- `GET /api/projects/:id/product` 返回 `{ profile, environments, documents, handbook: { usage, boundaries, release_notes, decisions, confirmedPractices }, knowledge, featureMap, codeGraph, askGaps, freshness }`。
- `GET /api/projects/:id/knowledge` 返回 `{ knowledge, environments }`，支持 `category`、`q`（LIKE 转义 `%`、`_`）。
- 写接口返回 `{ environment }` / `{ environments }` / `{ knowledge }`。

- [ ] **Step 1: 实现 `productOverview` 与 freshness**
  - freshness 项：镜像 sha 与图谱 sha、无镜像、超 3 天、手册 ≥90%、有文档无 `.md`/`.txt`、迁出说明（读取 meta 标记一次后清除或通过页面查询参数提示）。

- [ ] **Step 2: 实现接口路由**
  - `product`、`environments`、`environments/[envId]`、`knowledge`、`knowledge/[knowledgeId]`；权限与 400/403/404 文案对齐。
  - `GET /api/projects`、`GET /api/projects/:id` 增加 `environments: { id, name, kind, url, is_default }[]` 与 `knowledgeCount`。

- [ ] **Step 3: 产品页波组件**
  - `EnvironmentCards.tsx`、`KnowledgeList.tsx`、`ConfirmedPracticesList.tsx`；接入 `ProductOverview` 与 `handbook/page.tsx` 四组。
  - 知识条目筛选、搜索、新增/编辑/删除弹窗；`history` 仅筛可选，新建不可选。

- [ ] **Step 4: 运行测试并提交**

---

### Task 6: 问答「存为知识」与提示词

**Files:**
- Modify `src/lib/ask-core.ts`、`src/lib/ask-store.ts`
- Modify `src/app/projects/[id]/bugs/AskBeforeReport.tsx`、`NewBugPanel.tsx`、`bugs/page.tsx`
- Test `tests/ask-core.test.ts`、`tests/product-center-p1.test.ts`

- [ ] **Step 1: `buildAskPrompt` 新段**
  - 环境卡段：`项目环境（以环境卡为准，agent_notes 里冲突的说法以这里为准）：` 每卡 ≤500 字，默认标记。
  - 已确认做法段：最多 40 条、每条行为 ≤160 字、整段 ≤4000 字、超出末行写「更早的在项目「产品」页。」。
  - 知识条目段：按分数选前 8，没命中不输出段；段首「项目知识（只作对照，与代码冲突时以代码为准）：」；标题（分类）：正文摘录 ≤500，整段 ≤3500。
  - 空输入时与旧输出逐字一致。

- [ ] **Step 2: `startAsk` 读取并传入**
  - 读环境卡、已确认做法前 100、全部知识轻量投影。

- [ ] **Step 3: 「存为知识」按钮与确认弹窗**
  - `AskBeforeReport` 新增 `canSaveKnowledge`；每条完成回答下显示；弹窗预填 category=faq、标题=问题截 120、正文=去判断行截 4000 且超限提示不静默截断。`bugs/page.tsx` 用 `hasPermission(identity, "handbook.edit")` 经 `NewBugPanel` 传入。

- [ ] **Step 4: 运行测试并提交**

---

### Task 7: MCP、提示词版本与文档

**Files:**
- Modify `mcp/create-server.ts`
- Modify `src/lib/agent-prompts.ts`、`src/lib/agent-prompt-history.ts`
- Modify docs & tests

- [ ] **Step 1: MCP**
  - 新增 `get_project_knowledge(projectId, category?, q?)` 返回知识接口内容加 `usage`、`boundaries`、`release_notes`、`decisions`；说明「只读。环境以环境卡为准」。
  - `list_projects` 说明加 `environments`。

- [ ] **Step 2: 提示词版本**
  - Admin/User 提示词补环境卡优先与 `get_project_knowledge` 说明；历史文件冻结上一版，新版本 admin 26 / user 14。

- [ ] **Step 3: 文档更新**
  - `docs/api.md`、`docs/mcp-examples.md`、`docs/user-manual.md`、`README.md`、`PRODUCT.md`、`CHANGELOG.md`。

- [ ] **Step 4: 全量测试与收尾提交**
  - `npx vitest run` 全绿后提交。

---

## 这一步不做（留给 P2）

- 知识条目 `file_refs` 显示为 GitHub 链接与代码图谱摘要头反向列表。
- 知识条目反向链到来源问答/报障。
- 产品页统一搜索框。
- `.docx` / `.pdf` 文档正文抽取进入 `projectDocumentExcerpt`。
- 「验收与上线」的 `## 已发布` 改为查询生成。
