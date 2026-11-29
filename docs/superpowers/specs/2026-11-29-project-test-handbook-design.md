# 项目测试手册 — Design

日期：2026-11-29  
状态：已实施。

每个项目有一份测试手册。登录用户按步骤在真机或 PC 上操作，只保存自己的通过 / 不通过和实际结果。不通过时可以打开现有的新建报障页，改完再提交，提交成功后这一步挂上那张单的编号。

现有「手册」页保持四节：现在怎么用、产品决定、给 Agent 的边界、验收与上线。测试手册是另一个页签，两边不共用正文，也不共用编辑权限。报障状态机、确认权、项目手册四节都不改。勾选不写入门店业务系统。

这一版只做容器。Brandon 的业务流程、操作文字和截图等业务动线文档按最新代码改完后再填。空手册可以上线。

## 页面

项目分区在「报障」后面加 **测试**。能打开项目的人都看得到。

一份手册由若干流程组成。流程里是有顺序的步骤。每一步包含：

| 字段 | 必填 | 上限 | 说明 |
|---|---|---|---|
| 标题 | 是 | 200 字 | 预填报障标题时原样使用 |
| 在哪做 | 是 | `app` 或 `pc` | 页面上写「在 App 做」或「在 PC 做」 |
| 账号 | 否 | 80 字 | 只写账号名。密码不进步骤、不进预填正文 |
| 操作 | 否 | 8000 字 | 预填进报障的「复现步骤」 |
| 期望结果 | 否 | 8000 字 | 预填进报障的「期望」 |
| 截图 | 否 | 一张，50MB | png、jpg、jpeg、webp、gif |

没有流程时，成员看到「测试步骤还没写」。项目管理员在同一页看到添加入口。没有截图时，步骤仍可保存，图的位置显示「还没有截图」。

## 谁能看，谁能改

能打开项目的人都能读流程和步骤，并读写自己的结果。

改流程、步骤、顺序和截图的人，与网页上能改报障状态的人相同：该项目成员角色为管理员的人，以及在该项目上视为项目管理员的管理员级 API Key。账号管理员如果不是该项目的成员管理员，不能改步骤。拒绝时的文案沿用「需要管理员权限」。

勾选只属于登录用户，按用户 id 保存。API Key 没有个人勾选，也不能替人把报障挂到步骤上。

任何人读不到别人的勾选，包括项目管理员和账号管理员。接口不提供按别人查询。别人能看见的，只有提交之后的报障，可见性与现有报障相同。

## 数据

新表放进 [`src/lib/db.ts`](../../../src/lib/db.ts) 的 `SCHEMA`，用 `CREATE TABLE IF NOT EXISTS`。启动时现有库会补上。不改旧表。

```text
test_flows (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  position INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
)

test_steps (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  flow_id INTEGER NOT NULL REFERENCES test_flows(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  surface TEXT NOT NULL CHECK(surface IN ('app','pc')),
  account_label TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL DEFAULT '',
  expected TEXT NOT NULL DEFAULT '',
  image_path TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL,
  content_updated_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
)

test_results (
  id INTEGER PRIMARY KEY,
  step_id INTEGER NOT NULL REFERENCES test_steps(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK(status IN ('untested','pass','fail')) DEFAULT 'untested',
  actual TEXT NOT NULL DEFAULT '',
  bug_id INTEGER REFERENCES bugs(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(step_id, user_id)
)
```

流程标题必填，1–80 字。同一流程内步骤 `position` 从 1 连续排列。同一项目内流程同样从 1 连续排列。

`content_updated_at` 在标题、在哪做、账号、操作、期望结果、截图变化时更新。只调整顺序时不更新它。`updated_at` 每次保存步骤都更新。

删除项目时，流程、步骤、勾选随项目删除。报障仍按现有的项目删除行为。删除流程或步骤时，对应勾选删除。报障不删。删除报障时，勾选上的 `bug_id` 置空。

截图文件走现有上传目录，一步一张。换图或去掉图时删掉旧文件。去掉图把 `image_path` 置空，并更新 `content_updated_at`。

## 本人的勾选

每一步有三个结果：未测、通过、不通过，对应 `untested`、`pass`、`fail`。另有一段实际结果，可空，最长 8000 字。

保存结果或实际结果后立即写入。页面以最后一次成功的保存为准。这个人还没保存过时，不建结果行，页面显示未测、实际结果为空。`actual` 省略表示不改已保存的实际结果；传入空字符串会清空。

标成不通过不会创建报障。

本人结果的 `updated_at` 早于步骤的 `content_updated_at` 时，只在这个人的页面上显示「这一步在你勾选之后改过」。他再次保存这一步的结果或实际结果后，提示消失。没有结果行时不显示。

## 开成报障

按钮只在本人这一步的结果是不通过、且 `bug_id` 为空时出现。点下去进入该项目的报障页，并打开现有的新建报障层。标题和正文已经填好，人可以改，提交后才成为待处理报障。

预填：

- 标题是步骤标题，最长 200 字。
- 正文沿用现有四段：环境、复现步骤、期望、实际。
- 环境写「在 App 做」或「在 PC 做」、账号名（没有账号名就省略这一句），以及流程标题和这个人打开时的步骤序号。
- 复现步骤抄操作，期望抄期望结果，实际抄这个人已保存的实际结果。没写的段留空。
- 优先级默认 P2。
- 步骤截图不放进报障附件。

预填发生在浏览器里，用这个人当时看到的步骤。他在新建层里改字，不回写测试步骤，也不改他已保存的实际结果。

正文超过 20000 字时，从复现步骤和期望的末尾截掉，实际结果保留，环境保留。这样仍超过 20000 字时，再从实际结果末尾截掉。环境不截。现有标题、正文、优先级校验仍然生效。

提交走现有的创建报障接口，并多带一个 `stepId`。JSON 正文和 multipart 表单都认这个字段，两种创建走同一套挂接规则。服务端在创建报障的同一事务里处理挂接：

- 不带 `stepId`：与现在一样，只建报障。
- `stepId` 不属于这个项目，或步骤已删除：拒绝整次提交，文案「这一步已经没有了」，不建报障。
- 调用者不是登录用户：拒绝整次提交，文案「只有登录用户能把报障挂到测试步骤上」，不建报障。
- 本人这一步不是不通过：拒绝整次提交，文案「这一步现在不是不通过」，不建报障。
- 本人这一步已经有 `bug_id`：拒绝整次提交，文案「这一步已经挂了报障」，不建第二张。
- 本人这一步是不通过且还没有 `bug_id`：创建报障，报障人是这个登录用户，并把 `bug_id` 写入他的结果行。

挂上之后，按钮变成这张单的 `public_id`，点进去打开报障。同一人同一步不能再挂第二张。

结果改成通过或未测后，已挂上的报障留在原状态，编号仍显示在这一步上。报障被删除后，`bug_id` 为空；若结果仍是不通过，按钮回到「开成报障」。

## 步骤被改或删

改文字、换图、去掉图、改账号或改 App / PC，已有勾选和实际结果留在这一步上。已开出的报障保持提交时的标题和正文。

调整顺序时，勾选跟着步骤 id 走。报障正文里的序号仍是开单当时的序号。

删除一步，删除所有人在这一步上的结果。已开出的报障留在报障列表。删除整条流程，里面的步骤和结果一起删，报障留下。

两个项目管理员保存同一步时，后一次保存覆盖前一次。

## 失败时看到什么

勾选或实际结果保存失败时，页面留在上一次成功的结果上，并显示接口返回的那句原因。

步骤已经删掉后再保存结果：文案「这一步已经没有了」，列表刷新后不再出现这一步。

截图类型不对或超过 50MB：沿用现有上传文案「不支持的文件类型：…」或「单文件不能超过 50MB」。原图保持不动。文字若已另行保存，保持那次保存。

不是项目成员：沿用现有的打不开项目。能看项目但不是项目管理员：页面没有增删改入口；直接提交修改得到「需要管理员权限」。

## 接口

均要求能访问该项目。

- `GET /api/projects/:id/tests`：流程、步骤，以及当前登录用户自己的结果。API Key 调用时结果列表为空。响应里的步骤带 `changedAfterCheck`，只根据调用者自己的结果计算。
- `POST /api/projects/:id/test-flows`：项目管理员。正文 `{ title }`。
- `PATCH /api/projects/:id/test-flows/:flowId`：项目管理员。可改标题。
- `DELETE /api/projects/:id/test-flows/:flowId`：项目管理员。
- `POST /api/projects/:id/test-flows/reorder`：项目管理员。正文 `{ ids: number[] }`，必须是该项目全部流程 id 的一个排列。
- `POST /api/projects/:id/test-flows/:flowId/steps`：项目管理员。正文含标题、`surface`，其余可空。
- `PATCH /api/projects/:id/test-steps/:stepId`：项目管理员。只更新传入的字段。
- `DELETE /api/projects/:id/test-steps/:stepId`：项目管理员。
- `POST /api/projects/:id/test-flows/:flowId/steps/reorder`：项目管理员。正文 `{ ids: number[] }`，必须是该流程全部步骤 id 的一个排列。
- `POST /api/projects/:id/test-steps/:stepId/image`：项目管理员。multipart 一张图。再传一张则替换。
- `DELETE /api/projects/:id/test-steps/:stepId/image`：项目管理员。去掉图。
- `PUT /api/projects/:id/test-steps/:stepId/result`：登录用户。正文 `{ status, actual }`。`actual` 可省略，省略则不改原实际结果。API Key 拒绝，文案「只有登录用户能保存测试结果」。
- 现有 `POST /api/projects/:id/bugs` 接受可选的 `stepId`（JSON 字段或 multipart 表单字段）。规则见上文。

超限文案：

- 流程标题：「标题必填」或「标题不能超过 80 字」
- 步骤标题：「标题必填」或「标题不能超过 200 字」
- 账号：「账号不能超过 80 字」
- 操作：「操作不能超过 8000 字」
- 期望：「期望不能超过 8000 字」
- 实际结果：「实际结果不能超过 8000 字」
- `surface` 不是 `app` 或 `pc`：「要写明在 App 还是 PC 做」
- 结果状态非法：「结果只能是未测、通过或不通过」
- 排序 id 对不上：「顺序和现有条目对不上」

## 文档

- [`docs/api.md`](../../../docs/api.md)：补上上面的测试接口，并写明创建报障可以带 `stepId`。
- [`README.md`](../../../README.md) 和 [`docs/user-manual.md`](../../../docs/user-manual.md)：项目分区加上测试。写明谁能改步骤，勾选只有本人能看，不通过后要自己点开成报障才会建单，步骤截图不会自动变成报障附件。
- [`CHANGELOG.md`](../../../CHANGELOG.md) 记这一条。

不改 MCP 工具，不改 `list_projects` 的返回。

## 测试

- 成员能读步骤，能保存自己的三种结果和实际结果；再次读取仍是该用户的值。
- 成员的响应里没有别人的结果。用另一个用户的身份读取，看不到前者的通过 / 不通过。
- 成员直接修改步骤得到「需要管理员权限」。
- 项目管理员能新增、修改、调序、删除流程和步骤，能换图和去掉图。
- 账号管理员不是该项目成员管理员时，不能改步骤，能读步骤。
- 管理员级 API Key 在该项目上可以改步骤。它调用结果接口得到「只有登录用户能保存测试结果」，`GET` 的结果列表为空。
- 没有任何流程时，页面文案含「测试步骤还没写」。
- 标成不通过不会新增报障。
- 不通过且未挂接时，打开新建层：标题是步骤标题，正文四段分别含端、操作、期望、实际结果；默认优先级 P2。步骤图不在新报障的附件里。
- 带 `stepId` 提交成功后，结果行记下这张报障，报障人是该登录用户。再带同一个 `stepId` 提交得到「这一步已经挂了报障」，报障数量不增加。
- 结果不是不通过时带 `stepId` 提交，得到「这一步现在不是不通过」，不建报障。
- 步骤不存在时带 `stepId` 提交，得到「这一步已经没有了」，不建报障。
- API Key 带 `stepId` 提交，得到「只有登录用户能把报障挂到测试步骤上」，不建报障。
- 不带 `stepId` 的创建与现在一样。
- 删除已挂接的报障后，`bug_id` 为空。结果仍是不通过时，可以再挂一张新的。
- 挂接之后把结果改成通过，报障状态不变，编号仍在。
- 勾选之后修改步骤正文或截图，该用户的 `changedAfterCheck` 为真。再次保存结果后为假。只调序不把 `changedAfterCheck` 变成真。
- 修改步骤不改变已开出报障的标题和正文。
- 删除步骤后，该步结果不在了，已开出的报障还在。
- 删除流程后，其步骤和结果不在了，报障还在。
- 超过 50MB 或非图片的截图被拒绝，原图还在。
- 两个保存里后一次覆盖前一次。

## 这一版不做

- 预填 Brandon 或任何项目的业务流程和截图
- 让人看见别人的勾选，或做项目级进度汇总
- 按轮次开验收
- 标成不通过时自动建报障
- 同一步挂第二张报障
- 把步骤截图放进报障附件
- 在步骤或预填里写密码
- 导出勾选
- MCP 工具
- 改报障状态机、确认权、现有手册四节
