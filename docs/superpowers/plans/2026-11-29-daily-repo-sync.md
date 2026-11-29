# Daily Repo Sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The fixer runs existing tests and only commits after they pass; the nightly release agent pushes unpushed commits on every configured repo even when nothing is pending release.

**Architecture:** Behavior lives in the two live prompt constants. Tests lock the new sentences. Prompt history keeps five revisions by freezing the previous live text and dropping the oldest. Docs describe the same rule. `release-runner` stays unchanged.

**Tech Stack:** TypeScript prompt constants, Vitest.

## Global Constraints

- Fixer still commits and pushes after tests pass. Do not move push to the release agent only.
- Release agent fast-forwards or pushes the default branch only. No force push. Do not commit, stash, or reset uncommitted files.
- No change to the state machine, MCP tool blurbs, the user prompt, or `scripts/release-runner.mjs`.
- No new cron. The nightly release agent remains the daily run. Its pasted task is not edited in this repo.
- Prompt history stays at 5 revisions. The newest text equals the live constant.
- Do not invent a test command when the project has neither the `测试命令：` line nor an npm `test` script.

---

### Task 1: Lock the new prompt sentences

**Files:**
- Modify: `tests/agent-prompts.test.ts`
- Modify: `src/lib/agent-prompts.ts`
- Modify: `src/lib/agent-prompt-history.ts`

**Interfaces:**
- Consumes: `ADMIN_AGENT_PROMPT`, `RELEASE_AGENT_PROMPT`, `AGENT_PROMPT_REVISIONS`
- Produces: admin revision 22 and release revision 6, each pointing at the live constant

- [x] **Step 1: Write the failing test**

In `tests/agent-prompts.test.ts`, add assertions that the live admin prompt contains `测试失败先改到通过`, `还没通过就不要 commit`, `不要 push，不要 submit_fix`, `哪条测试没过`, `不另造测试`, and still contains `失败不要 submit_fix`.

Add assertions that the live release prompt contains `没有待发布也要推`, `deployMode 不是 restart 或 ecs_deploy 也要推`, `不要 force push`, `没有待发布时，不调用 mark_released`, `仓库同步`, `成功的推送写不必介入`, and `今晚没有待发布`, and does not contain `没有待发布的跳过`.

Change the newest-revision expectations to admin version 22 with changes containing `测试失败先改到通过`, and release version 6 with changes containing `没有待发布也要推`. Assert revision `[1]` of each does not contain that new sentence.

- [x] **Step 2: Run the test**

Run: `npx vitest run tests/agent-prompts.test.ts`

Expected: FAIL because the live prompts and revision numbers do not match yet.

- [x] **Step 3: Update the live prompts**

In `ADMIN_AGENT_PROMPT`, on the fault path, the product-accepted path, and `release_hold`: tests must be repaired and re-run before commit. While red, do not commit, push, or `submit_fix`. With no test command and no npm test script, do not invent tests.

In `RELEASE_AGENT_PROMPT`, sync every configured local repo before pending-release review. Push when the default branch is ahead, including when nothing is pending and when deploy mode is not automatic. Do not force push. A sync failure with nothing pending does not call `mark_released`. Email gains a `仓库同步` section when a push happened or a sync failed. Keep `今晚没有待发布` for the quiet night.

- [x] **Step 4: Archive the previous prompts**

Freeze today's admin text as version 21 and today's release text as version 5. Add version 22 and version 6 pointing at the live constants. Drop admin version 17 and release version 1.

- [x] **Step 5: Run the test**

Run: `npx vitest run tests/agent-prompts.test.ts`

Expected: PASS

### Task 2: Document the rule

**Files:**
- Modify: `docs/user-manual.md`
- Modify: `README.md`
- Modify: `CHANGELOG.md`

- [x] **Step 1: Write the same rule in the manual, the README nightly section, and the changelog**

Manual and README: the fixer runs tests and only then commits and pushes. The release agent syncs every configured repo each night, including when nothing is pending. The runner still syncs only when a deploy is queued. The pasted nightly task must be updated from the new release prompt.

Changelog: one bullet under the current `0.1.0` additions.

- [x] **Step 2: Re-run the prompt tests**

Run: `npx vitest run tests/agent-prompts.test.ts`

Expected: PASS
