# 测试通过再提交，每晚同步仓库 — Design

日期：2026-11-29  
状态：已实施。处理 agent 测过并自己 commit 并 push。发布 agent 每天再把还没推的本地提交推上去，没有待发布也做。

## 目标

处理 agent 改完代码，先跑项目已有的测试。失败就在这一轮里改到通过，然后再 commit 并 push，再交修复说明。发布 agent 在复核、部署之前，对每个已配置的本地仓库做快进同步：只落后就拉取，只超前就把默认分支上的本地提交 push 到远端。这样 GitHub 上的默认分支至少在每晚那一次任务里是最新的。

## 不做

- 不改状态机，服务端仍不检查 git。
- 不改 `scripts/release-runner.mjs`。它仍只在有待部署时同步。不新开定时任务，避免两个入口同一晚都推。
- 不 force push。不提交、不 stash、不 reset 未提交文件。不推默认分支以外的分支。
- 不改用户级提示词，不改 MCP 工具的一行说明。
- 没有测试命令、也没有 `npm test` 时，不另造一套测试。
- 发布 agent 不因为同步去部署，也不改报障状态。
- 不改 ZCode 任务配置。夜间任务存的是贴进去的全文。产品里的提示词更新后，要重新贴进定时任务，任务才会按新规则跑。

## 处理 agent

只改 [`src/lib/agent-prompts.ts`](../../../src/lib/agent-prompts.ts) 的 `ADMIN_AGENT_PROMPT`。叫醒仍用这份全文。

故障、产品经理已经点过「可以做」、发布拦住后补改动，三条都遵守：

1. 提交前在准备提交的检出里跑项目测试命令。命令仍只认 `agent_notes` 里单独成行、以「测试命令：」开头的那一行；没有就用 `package.json` 的 `test` script，命令是 `npm test`。
2. 测试失败先改到通过，再跑同一条命令。不要删掉断言，也不要用跳过或 `--deselect` 把失败藏掉。
3. 还没通过就不要 commit，不要 push，不要 `submit_fix`。停在修复中，并在该行写明哪条测试没过。失败不要 `submit_fix`。
4. 没有测试命令、也没有 `test` script 时，不另造测试。复现步骤通过后就可以提交。
5. 服务里新增了调用，同一提交要补上对应单测的 mock。这条保持不变。
6. 通过后先 commit 并 push，再 `submit_fix`，然后 `record_change`（kind=fix）。默认仍不要 `run_release`。

## 发布 agent

只改 `RELEASE_AGENT_PROMPT`。顺序是先同步，再看待发布。

对 `/Users/shzx/Apps/bugboard-wake/wake.config.json` 的 `projects` 里每个有本地目录的项目都同步。没有待发布也要推。`deployMode` 不是 `restart` 或 `ecs_deploy` 也要推。

能同步的条件与现在相同：目录存在并且是 git；origin 与 `github_url` 是同一个仓库（`git@host:path` 和 `https://host/path` 主机名与路径相同就算对齐）；当前分支是 `default_branch`。

- 只落后：`git pull --ff-only`。
- 只超前：`git push`，把这条默认分支上还没推的本地提交推上去。工作区不干净也可以 push。未提交文件不 commit、不 stash、不 reset。
- 已经对齐：继续。
- 分叉、目录或分支或 origin 对不上，或 pull 会改到未提交文件：不要 force push。这项还有待发布时，按原来的整项目停手，同一次失败只记一次 `mark_released`。这项没有待发布时，不调用 `mark_released`，不部署，不改报障状态，记入邮件「仓库同步」，建议介入。

同步本身不部署，也不改报障状态。同步之后，没有待发布的不做复核、不部署。`deployMode` 不是 `restart` 或 `ecs_deploy` 的不做复核、不部署，不改状态。复核、测试、撤回、发布命令和健康检查保持现在的规则。

`wake.config.json` 里没有目录的项目无法同步。它还有待发布时，仍按原来的整项目停手。

## 邮件

没有任何待发布、并且每个已配置仓库都已经和远端对齐时，正文只有「今晚没有待发布」。

有待发布时仍是原来的两段：「已发布」和「请看是否介入」。

有推送，或有同步没做成时，再加一段，标题为「仓库同步」。每个这样的项目写项目名、推送了还是停了、建议介入或不必介入。成功的推送写不必介入。不贴 diff。

## 提示词历史

[`src/lib/agent-prompt-history.ts`](../../../src/lib/agent-prompt-history.ts) 仍只留 5 版，最新一版的正文等于现在的常量。

- 管理员级：新版本 22。上一版冻结为现在的全文。丢掉版本 17。
- 发布：新版本 6。上一版冻结为现在的全文。丢掉版本 1。
- 用户级不动。

## 文档

- [`docs/user-manual.md`](../../../docs/user-manual.md)：处理 agent 先跑测试，通过后才 commit 并 push。发布 agent 每晚同步每个已配置仓库，没有待发布也推本地提交。
- [`README.md`](../../../README.md) 的「夜间发布」：同上，并写明 `release-runner` 仍只在有待部署时同步。定时任务要重新贴上发布提示词。
- [`CHANGELOG.md`](../../../CHANGELOG.md) 记这一条。

## 测试

[`tests/agent-prompts.test.ts`](../../../tests/agent-prompts.test.ts)：

- 当前管理员级提示词含「测试失败先改到通过」「还没通过就不要 commit」「不要 push，不要 submit_fix」「哪条测试没过」「不另造测试」，并仍含「失败不要 submit_fix」。
- 当前发布提示词含「没有待发布也要推」「deployMode 不是 restart 或 ecs_deploy 也要推」「不要 force push」「没有待发布时，不调用 mark_released」「仓库同步」「成功的推送写不必介入」，并仍含「今晚没有待发布」。当前发布提示词不含「没有待发布的跳过」。
- 最新修订是管理员级 22、发布 6。上一版不含上面这两句新要求。五版上限、正文各不相同、最新正文等于当前常量，这些保持不变。
