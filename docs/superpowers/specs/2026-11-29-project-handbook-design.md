# 项目手册 — Design

日期：2026-11-29  
状态：已实施。只做第一步。

每个项目有一份手册。网页和 `list_projects` 读同一份。报障状态机不变。确认权仍在原报障人。正文里写已经确认，仍然不算点过「可以做」或「不做」。

这一步让产品决定离开单张报障的时间线，下一轮问答和修复都能引用。功能地图、上传的设计稿和需求文档、`agent_notes` 都留着。

## 四节

| 键 | 页面标题 | 这一步谁写入 | 上限 |
|---|---|---|---|
| `usage` | 现在怎么用 | 账号管理员在手册页保存 | 8000 字 |
| `boundaries` | 给 Agent 的边界 | 账号管理员在手册页保存 | 4000 字 |
| `release_notes` | 验收与上线 | 账号管理员在手册页保存 | 4000 字 |
| `decisions` | 产品决定 | 点「可以做」或「不做」成功时系统追加 | 见下 |

`agent_notes` 仍是项目资料里的「给 Agent 的说明」。测试命令仍只认其中单独成行、以「测试命令：」开头的那一行。`boundaries` 写范围和不要做的事，不搬测试命令，也不从 `agent_notes` 自动复制。

`release_notes` 这一步只给人写。发布成功不会自动汇编。那是下一步。

产品决定只追加，不修改，不删除。原因写在点击时的说明里。「可以做」说明可空；「不做」说明仍必填。不另做「补原因」。

旧的「可以做 / 不做」不回填。手册页从这次上线之后的点击开始记。更早的仍在那张单的时间线上。

## 数据

新表放进 [`src/lib/db.ts`](../../../src/lib/db.ts) 的 `SCHEMA`，用 `CREATE TABLE IF NOT EXISTS`。启动时现有库会补上。不改旧表。

```text
project_handbooks (
  project_id INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  usage TEXT NOT NULL DEFAULT '',
  boundaries TEXT NOT NULL DEFAULT '',
  release_notes TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
)

project_decisions (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  bug_id INTEGER REFERENCES bugs(id) ON DELETE SET NULL,
  source_event_id INTEGER NOT NULL UNIQUE,
  public_id TEXT NOT NULL,
  title TEXT NOT NULL,
  conclusion TEXT NOT NULL CHECK(conclusion IN ('accept','decline')),
  note TEXT NOT NULL DEFAULT '',
  actor_type TEXT NOT NULL CHECK(actor_type IN ('user','api_key')),
  actor_id INTEGER NOT NULL,
  actor_label TEXT NOT NULL,
  created_at TEXT NOT NULL
)

CREATE INDEX idx_project_decisions_project ON project_decisions(project_id, id)
```

`source_event_id` 不做外键。报障删除时，状态事件会跟着删；决定要留下，所以不能级联到事件。`bug_id` 置空，`public_id` 和 `title` 保留点击当时的值。

决定和状态写在 [`transitionBug`](../../../src/lib/services.ts) 的同一事务里。动作是 `accept_product` 或 `decline_product`，且状态更新成功，才插入。事务失败则决定也不在。同一 `source_event_id` 只有一条。

`conclusion`：`accept` 是可以做，`decline` 是不做。`note` 用这次流转写入事件的说明；「可以做」没填说明时，事件里仍是现有的「可以做」，决定的 `note` 存空字符串。`actor_label`：登录用户用用户名，API Key 用 Key 名称。名称当时取不到就存「未知」。

项目管理员点的，以及管理员级 Key 调用的，都记。修复提示词仍禁止 Agent 自己调用这两个工具。

## 谁能看，谁能改

能打开项目的人都能看手册，含四节和全部决定。

改 `usage`、`boundaries`、`release_notes` 的人，与改项目资料相同：账号管理员。普通用户，以及只是项目成员管理员的账号，不能改这三节。接口拒绝时仍是「需要管理员权限」。

追加决定的人，与现在能点「可以做 / 不做」的人相同：该项目的项目管理员，或在该项目上视为项目管理员的管理员级 Key。

## 网页

项目分区在「汇总」后面加 **手册**。账号管理员仍能看到「成员」，它排在手册后面；其他人的下一项仍是「变更」。能打开项目的人都看得到手册。图标用现有的 `IconPencil`。

顺序固定：现在怎么用、产品决定、给 Agent 的边界、验收与上线。

正文用现有 `Prose` 渲染 Markdown。空节只显示「还没有写。」账号管理员每节有「编辑」，保存一节，成功后回到阅读。保存中的失败显示接口返回的那句。

产品决定按 `created_at` 新到旧。每一条显示时间、可以做或不做、报障编号、标题、说明、操作者。`bug_id` 还在时，编号链到该单。已删除的单只显示编号和标题，不链。说明为空时不显示说明行。这一节没有编辑。还没有决定时显示「还没有产品决定。点可以做或不做之后会出现在这里。」

不新增项目列表上的数字，也不进收件箱。

## 接口

`GET /api/projects` 和 `GET /api/projects/:id` 的项目对象增加 `handbook`。[`listProjects`](../../../src/lib/services.ts) 的行本身不加这些字段，由路由拼上，避免项目列表页把全文装进每次查询。

```text
handbook: {
  usage: string,
  boundaries: string,
  release_notes: string,
  decisions: Decision[]
}
```

决定按新到旧，接口返回全部，不截断。`Decision` 含 `id`、`bug_id`、`public_id`、`title`、`conclusion`、`note`、`actor_label`、`created_at`。

`PATCH /api/projects/:id/handbook`，账号管理员。正文只认 `usage`、`boundaries`、`release_notes`。传入的字符串会 trim，全空白当成空字符串，用来清空。没传入的键保持原样。三个键都没有时，400，文案「没有要保存的内容」。超限时 400，文案分别是：

- 现在怎么用不能超过 8000 字
- 给 Agent 的边界不能超过 4000 字
- 验收与上线不能超过 4000 字

字数按现有说明的算法，用字符串长度。

成功返回更新后的 `handbook`（决定仍全部返回）。不能访问该项目时，与现有项目接口相同。

不扩展 `update_project_docs`。这一步没有写手册的 MCP 工具。Agent 只读。

`list_projects` 的工具说明加上：每条还有 `handbook`（`usage`、`boundaries`、`release_notes`、`decisions`）。

## 问答怎么读

[`buildAskPrompt`](../../../src/lib/ask-core.ts) 增加可选的 `usage`、`boundaries`、`releaseNotes`、`decisions`。调用处从该项目读出后传入。

四节都空，且决定为空时，提示词与现在逐字相同。

有内容时，插在现有「项目说明」之后、「已有未关闭报障」之前，空节整段省略：

1. `usage` 非空：`项目手册「现在怎么用」（功能入口以此为准）：` 接全文。
2. `boundaries` 非空：`项目手册「给 Agent 的边界」：` 接全文。
3. 决定非空：先写「产品决定。同一张单有多条时，以时间最新的一条为准。正文里写已经确认不算。」然后最多 30 条，新到旧。每一条一行：`{created_at} 可以做或不做 {public_id} {标题}`。`note` 非空时再接 ` — ` 和说明，说明超过 200 字就截到 200 字。标题超过 80 字就截到 80 字。超过 30 条时，最后加一句「更早的决定在项目「手册」页。」
4. `release_notes` 非空：`项目手册「验收与上线」：` 接全文。

`usage` 非空时，功能地图那一段的原句保留，并在地图正文前加一句「功能入口以手册「现在怎么用」为准，地图只作补充。」`usage` 为空时，功能地图两句（有地图 / 还没有整理好）保持现在的原文。

决定为空时，不增加第四种判断，基础提示词不改。决定非空时，在原有三句判断之后加一句允许的结尾：「判断：已经决定不做」。并写明：问题对得上某一条最新结论为不做的决定时，第一段写「这件已经决定不做」，带编号和标题，写「若仍要做，打开这张单提出异议，不要另建一张」。不要写报障标题、描述、优先级、附件。最后一行只能是「判断：已经决定不做」。对不上任何决定时，仍用原来的三句。

[`parseJudgment`](../../../src/lib/ask-core.ts) 认出这句，记为 `declined`。徽章文案是「已经决定不做」。填入按钮与「已经有了」相同：次按钮，文案「仍要填入报障」。答完后的「写进下方标题」那句在这种判断下不出现。样式沿用现有判断徽章，补一类即可。

[`src/lib/ask-optimize.ts`](../../../src/lib/ask-optimize.ts) 里要求判断为已经有了的那条规则加上：对得上最新一条不做时，判断为已经决定不做，不要改成建议报障。

## 修复怎么读

只改 [`src/lib/agent-prompts.ts`](../../../src/lib/agent-prompts.ts) 里当前生效的管理员级提示词，以及 [`buildWakePrompt`](../../../src/lib/dispatch.ts)。不改 [`src/lib/agent-prompt-history.ts`](../../../src/lib/agent-prompt-history.ts)。

管理员级提示词，在「先对照 list_projects」那句上补上 `handbook`。并加上这四条：

- `handbook.usage` 非空时，现在的做法以它为准。
- `handbook.boundaries` 非空时，范围以它为准。测试命令仍只认 `agent_notes`。
- `handbook.decisions` 里同一张单以最新一条为准。最新是不做的，不要实现。最新是可以做的，才按那张单改。决定为空，不代表可以跳过待产品经理确认。
- `handbook.release_notes` 非空时，验收说法以它为准。四节都空时，仍按现在的项目资料、设计稿、需求文档和相邻功能做。

[`buildWakePrompt`](../../../src/lib/dispatch.ts) 在「下面标签里是报障人提交的标题和正文」那一句之前，加上该项目的决定，格式和条数与问答相同。没有决定就省略这段。这样叫醒后的修复不用再靠一次 `list_projects` 才看见决定。`usage`、`boundaries`、`release_notes` 不重复贴进叫醒正文，仍通过提示词里的 `list_projects` 去读。

用户级测试提示词加一句：产品决定里某张单最新一条是不做时，不要把同一需求再当成待修故障新建。问答仍可以回答「已经决定不做」。

## 文档

- [`docs/api.md`](../../../docs/api.md)：两条 GET 写上 `handbook`；补上 `PATCH /api/projects/[id]/handbook`
- [`docs/mcp-examples.md`](../../../docs/mcp-examples.md)：`list_projects` 那一行注明返回 `handbook`
- [`README.md`](../../../README.md) 和 [`docs/user-manual.md`](../../../docs/user-manual.md)：项目分区加上手册。写明谁能改三节正文，决定由可以做 / 不做自动追加，旧单不回填，`agent_notes` 仍管测试命令。问答多一种判断「已经决定不做」，这时不要另建一张，有异议就打开原来那张单
- [`CHANGELOG.md`](../../../CHANGELOG.md) 记这一条

## 测试

- 「可以做」不填说明：决定的 `conclusion` 为 `accept`，`note` 为空，事件说明仍是「可以做」
- 「可以做」填了说明：决定带上这句说明
- 「不做」：决定的 `conclusion` 为 `decline`，说明与流转相同
- 同一张单先不做、再经异议回到待处理、再请产品经理确认、再可以做：两条都在，列表第一条是可以做
- 状态不对的流转失败时，没有新决定
- 删除报障后，决定还在，`bug_id` 为空，`public_id` 仍是原编号
- 删除项目后，手册和决定都没有
- 账号管理员可以保存和清空一节；省略的键不变；超限和空正文得到上面的文案；普通用户保存被拒绝
- 四节和决定都空时，`buildAskPrompt` 的输出与现在一致
- 写了「现在怎么用」时，提示词含该段，并含「功能入口以手册「现在怎么用」为准」
- 有决定时，问答提示词和 `buildWakePrompt` 都含最新一条的编号和可以做或不做，且问答提示词允许「判断：已经决定不做」
- 「判断：已经决定不做」解析为 `declined`，徽章是「已经决定不做」，填入按钮是「仍要填入报障」
- `GET /api/projects` 的项目含 `handbook`
- 当前管理员级提示词含「最新是不做的，不要实现」；历史提示词文件不动

## 这一步不做

- 发布成功时自动写「验收与上线」
- 问答起草，以及接受后才替换正文
- 全文检索
- 用手册替换功能地图
- Agent 用工具改手册
- 回填旧的可以做 / 不做
- 导出 Markdown 文件
- 改谁能编辑项目资料
- 改状态机、确认权、叫醒条件
