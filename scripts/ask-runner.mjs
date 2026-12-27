import { createHmac } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  AGENT_LABELS,
  appendDeepBrief,
  askAgentCandidates,
  askEnv,
  askSearchTerms,
  buildAskArgv,
  callbackAllowed,
  chooseAskPath,
  collectAskHits,
  documentsFromPrompt,
  draftAskAnswer,
  explainAskFailure,
  fallbackAskAnswer,
  isQuotaFailure,
  isTransientAskFailure,
  rejectPromptEcho,
  withFilingAdvice,
  featureMapFromPrompt,
  isFeatureMapPrompt,
  parseAskStreamLine,
  questionFromPrompt,
  headingLabels,
  phraseLabels,
  screenLines,
} from "./ask-protocol.mjs";
import { graphOutDir, queryCodeGraph } from "./code-graph.mjs";

const userChains = new Map();
const mapChains = new Map();

function sign(secret, body) {
  return createHmac("sha256", secret).update(body).digest("hex");
}

export function enqueueAsk(key, job, lane = "user") {
  if (lane === "map") {
    const prevUser = userChains.get(key) || Promise.resolve();
    const prevMap = mapChains.get(key) || Promise.resolve();
    const next = Promise.all([prevUser, prevMap]).then(job, job);
    mapChains.set(key, next);
    return next.finally(() => {
      if (mapChains.get(key) === next) mapChains.delete(key);
    });
  }
  const prev = userChains.get(key) || Promise.resolve();
  const next = prev.then(job, job);
  userChains.set(key, next);
  return next.finally(() => {
    if (userChains.get(key) === next) userChains.delete(key);
  });
}

export function gitSync(cwd, args) {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    timeout: 12000,
    killSignal: "SIGKILL",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  return {
    code: result.status ?? 1,
    stdout: result.stdout || "",
    stderr: result.stderr || result.error?.message || "",
  };
}

export function assertAskRoot(root) {
  if (!root || typeof root !== "string") throw new Error("没有配置问答目录 askRoot");
  const abs = path.resolve(root);
  fs.mkdirSync(abs, { recursive: true });
  const real = fs.realpathSync(abs);
  const home = fs.realpathSync(os.homedir());
  if (real === home || real === path.parse(real).root) throw new Error("问答目录不能是用户主目录或磁盘根目录");
  if (fs.existsSync(path.join(real, "wake.config.json"))) throw new Error("问答目录里不能放叫醒配置");
  return real;
}

function addInterfaceFile(files, full) {
  if (files.includes(full) || !/\.(ts|tsx)$/.test(full)) return;
  try {
    if (fs.statSync(full).isFile() && fs.statSync(full).size < 1_200_000) files.push(full);
  } catch {
    // 缺文件就跳过
  }
}

export function interfaceLines(dir) {
  const files = [];
  for (const rel of ["lib/i18n", "packages/i18n/src"]) {
    const abs = path.join(dir, rel);
    if (!fs.existsSync(abs)) continue;
    for (const name of fs.readdirSync(abs)) addInterfaceFile(files, path.join(abs, name));
  }
  const skip = new Set(["node_modules", "dist", ".git", "target", "build", "coverage", ".next", "vendor"]);
  const enter = new Set(["src", "platform", "frontend", "locales", "langs", "lib", "packages", "app", "i18n", "modules"]);
  const walk = (abs, depth) => {
    if (depth > 7 || files.length >= 80) return;
    let entries = [];
    try {
      entries = fs.readdirSync(abs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (skip.has(entry.name)) continue;
      const full = path.join(abs, entry.name);
      if (entry.isDirectory()) {
        if (depth === 0 || enter.has(entry.name)) walk(full, depth + 1);
      } else if (/zh-cn\.ts$|zh_CN\.ts$|page-titles\.ts$|siteChrome\.ts$|navigation\.ts$/i.test(entry.name)) addInterfaceFile(files, full);
    }
  };
  walk(dir, 0);
  const localeText = files.map((file) => fs.readFileSync(file, "utf8")).join("\n");
  const headings = [];
  const seenHeads = new Set();
  const walkViews = (abs, depth) => {
    if (depth > 6 || seenHeads.size >= 400) return;
    let entries = [];
    try {
      entries = fs.readdirSync(abs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (skip.has(entry.name) || entry.name === "test" || entry.name === "tests") continue;
      const full = path.join(abs, entry.name);
      if (entry.isDirectory()) walkViews(full, depth + 1);
      else if (/\.(tsx|vue|ts)$/.test(entry.name) && !/\.test\./.test(entry.name) && !seenHeads.has(full)) {
        seenHeads.add(full);
        try {
          const text = fs.readFileSync(full, "utf8");
          if (text.length < 800_000) {
            if (/\.(tsx|vue|ts)$/.test(entry.name)) headings.push(headingLabels(text));
            if (/ui-dict|ui-web|ui-gaps/.test(entry.name)) headings.push(screenLines(text));
            if (/\.(tsx|vue)$/.test(entry.name) || /types|state-machine|labels|status/i.test(entry.name)) headings.push(phraseLabels(text));
          }
        } catch {
          // 读不到的页面不参与入口名称
        }
      }
    }
  };
  walkViews(dir, 0);
  for (const rel of ["scripts/ask-runner.mjs", "scripts/wake-agent.mjs"]) {
    try {
      const abs = path.join(dir, rel);
      if (fs.existsSync(abs)) headings.push(phraseLabels(fs.readFileSync(abs, "utf8")));
    } catch {
      // 读不到的脚本不参与入口名称
    }
  }
  return [screenLines(localeText), phraseLabels(localeText), ...headings].filter(Boolean).join("\n");
}

function manualRank(rel) {
  const lower = rel.toLowerCase();
  if (lower.includes("admin-user-manual") || lower.includes("用户手册")) return 3;
  if (lower.includes("manual") || lower.includes("手册") || lower.includes("help")) return 2;
  if (lower.includes("guide")) return 1;
  return 0;
}

function manualExcerpts(dir, hits) {
  const paths = [];
  for (const hit of hits || []) {
    const rel = String(hit?.path || "").replace(/\\/g, "/").trim();
    if (!rel.endsWith(".md") || rel.includes("..") || path.isAbsolute(rel) || paths.includes(rel)) continue;
    paths.push(rel);
  }
  paths.sort((left, right) => manualRank(right) - manualRank(left));
  paths.splice(3);
  const chunks = [];
  for (const rel of paths) {
    try {
      const lines = fs.readFileSync(path.join(dir, rel), "utf8").split("\n");
      const kept = [];
      for (let index = 0; index < lines.length && index < 2500; index += 1) {
        const line = lines[index];
        if (
          /（\s*`?\/[a-z]/i.test(line) ||
          /^\|\s*`?\/[a-z]/i.test(line) ||
          /^\|\s*[\u4e00-\u9fff]{2,12}\s*\|/.test(line)
        ) {
          kept.push(line.slice(0, 300));
        }
      }
      chunks.push(kept.join("\n"));
    } catch {
      // 测试里的命中文件不必真的在磁盘上
    }
  }
  return chunks.join("\n");
}

/** 只读取当前 HEAD 作为回答的元信息，不要求仓库干净或与远端同步；没有提交也不影响回答。 */
function readHeadSha(dir, git) {
  try {
    const head = git(dir, ["rev-parse", "HEAD"]);
    const sha = String(head?.stdout || "").trim();
    return head && head.code === 0 && /^[0-9a-f]{7,64}$/i.test(sha) ? sha : "";
  } catch {
    return "";
  }
}

function spawnAgent(command, args, cwd, env) {
  return spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
}

function parsePorcelainZ(stdout) {
  const entries = {};
  const renames = [];
  const tokens = String(stdout || "").split("\0");
  for (let index = 0; index < tokens.length; ) {
    const token = tokens[index];
    index += 1;
    if (!token || token.length < 4) continue;
    const code = token.slice(0, 2);
    const rel = token.slice(3);
    if (!rel) continue;
    entries[rel] = code;
    if (/[RC]/.test(code)) {
      const orig = tokens[index] || "";
      index += 1;
      if (orig) {
        renames.push([rel, orig]);
        if (!entries[orig]) entries[orig] = code;
      }
    }
  }
  return { entries, renames };
}

/** 问答开始前记录共享工作区状态，后面只恢复本次新出现的改动。 */
export function snapshotWorkingTree(dir, git = gitSync) {
  const status = git(dir, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
  const parsed = status && status.code === 0 ? parsePorcelainZ(status.stdout) : { entries: {}, renames: [] };
  const head = git(dir, ["rev-parse", "HEAD"]);
  const branch = git(dir, ["rev-parse", "--abbrev-ref", "HEAD"]);
  return {
    entries: parsed.entries,
    renames: parsed.renames,
    head: String(head?.stdout || "").trim(),
    branch: String(branch?.stdout || "").trim(),
  };
}

function removeEmptyParents(file, root) {
  const stop = path.resolve(root);
  let current = path.dirname(path.resolve(file));
  while (current !== stop && current.startsWith(`${stop}${path.sep}`)) {
    try {
      if (fs.readdirSync(current).length) break;
      fs.rmdirSync(current);
    } catch {
      break;
    }
    current = path.dirname(current);
  }
}

function removeAskPath(dir, rel) {
  const root = path.resolve(dir);
  const full = path.resolve(root, rel);
  if (!full.startsWith(`${root}${path.sep}`)) return false;
  try {
    fs.rmSync(full, { recursive: true, force: true });
    removeEmptyParents(full, root);
    return true;
  } catch {
    return false;
  }
}

function inboxRoot(askRoot, runId = "") {
  const scope = `run-${String(runId || Date.now()).replace(/[^\w.-]+/g, "_")}`;
  return path.join(assertAskRoot(askRoot), ".ask-inbox", scope);
}

function removeAbsolutePath(target, root) {
  const stop = path.resolve(root);
  const full = path.resolve(target);
  if (!full.startsWith(`${stop}${path.sep}`)) return false;
  try {
    fs.rmSync(full, { recursive: true, force: true });
    removeEmptyParents(full, stop);
    return true;
  } catch {
    return false;
  }
}

export function clearAskImages(askRoot, saved, runId = "") {
  const base = runId ? inboxRoot(askRoot, runId) : path.join(path.resolve(askRoot), ".ask-inbox");
  let cleared = 0;
  for (const abs of saved || []) {
    if (removeAbsolutePath(abs, base)) cleared += 1;
  }
  if (runId) {
    try {
      const scopeDir = inboxRoot(askRoot, runId);
      if (fs.existsSync(scopeDir) && fs.readdirSync(scopeDir).length === 0) fs.rmdirSync(scopeDir);
      const parent = path.dirname(scopeDir);
      if (fs.existsSync(parent) && fs.readdirSync(parent).length === 0) fs.rmdirSync(parent);
    } catch {
      // 清理可选
    }
  }
  return cleared;
}

export async function placeAskImages(askRoot, images, fetchImpl, origin, runId = "") {
  const allowed = String(origin || "").replace(/\/$/, "");
  const inbox = inboxRoot(askRoot, runId);
  const saved = [];
  for (const image of images || []) {
    const url = String(image?.url || "");
    if (!allowed || !url.startsWith(`${allowed}/api/ask-images/`)) continue;
    let response;
    try {
      response = await fetchImpl(url);
    } catch {
      continue;
    }
    if (!response?.ok || typeof response.arrayBuffer !== "function") continue;
    const name = path.basename(String(image.name || "image.png")).replace(/[^\w.-]+/g, "_").slice(0, 80);
    if (!name || name.startsWith(".")) continue;
    fs.mkdirSync(inbox, { recursive: true });
    const file = path.join(inbox, name);
    fs.writeFileSync(file, Buffer.from(await response.arrayBuffer()));
    saved.push(file);
  }
  return saved;
}

/** 只恢复问答前干净、问答过程中才新增或修改的路径；原本已有的脏状态一律跳过。 */
export function revertAskMutations(dir, before, git = gitSync) {
  const after = snapshotWorkingTree(dir, git);
  const beforePaths = new Set(Object.keys(before?.entries || {}));
  const untracked = new Set();
  const tracked = new Set();
  for (const [rel, code] of Object.entries(after.entries || {})) {
    if (beforePaths.has(rel)) continue;
    if (code === "??") untracked.add(rel);
    else tracked.add(rel);
  }
  for (const [rel, orig] of after.renames || []) {
    if (beforePaths.has(rel) || beforePaths.has(orig)) continue;
    if (after.entries[rel] === "??") untracked.add(rel);
    else tracked.add(rel);
    if (after.entries[orig] === "??") untracked.add(orig);
    else tracked.add(orig);
  }
  let reverted = 0;
  for (const rel of untracked) {
    if (removeAskPath(dir, rel)) reverted += 1;
  }
  const restorePaths = [...tracked];
  if (restorePaths.length) {
    const result = git(dir, ["restore", "--source=HEAD", "--staged", "--worktree", "--", ...restorePaths]);
    if (result && result.code === 0) reverted += restorePaths.length;
    else {
      console.error(`问答恢复改动失败：${String(result?.stderr || result?.stdout || "git restore 失败").trim().slice(0, 300)}`);
    }
  }
  const headChanged = Boolean(after.head && before?.head && after.head !== before.head);
  const branchChanged = Boolean(after.branch && before?.branch && after.branch !== before.branch);
  if (headChanged || branchChanged) {
    console.error(`问答发现分支指针变化：${before?.branch || ""}@${before?.head || ""} -> ${after.branch || ""}@${after.head || ""}`);
  }
  return { reverted, headChanged, branchChanged, skippedBefore: beforePaths.size };
}

function readAgent(child, onLine, timeoutMs = 4 * 60 * 1000) {
  return new Promise((resolve, reject) => {
    let buf = "";
    let stderr = "";
    let aborted = false;
    const timer = setTimeout(() => {
      aborted = true;
      child.kill("SIGTERM");
    }, timeoutMs);
    child.stdout?.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      let idx;
      while ((idx = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 1);
        if (onLine(line) === "abort") {
          aborted = true;
          child.kill("SIGTERM");
        }
      }
    });
    child.stderr?.on("data", (chunk) => {
      stderr = `${stderr}${chunk.toString("utf8")}`.slice(-4000);
    });
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (buf.trim()) onLine(buf);
      resolve({ code: code ?? 1, stderr, aborted });
    });
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function postCallback(config, payload, event, post, attempts = 3) {
  const secret = config.callbackSecret || config.secrets?.[0];
  if (!secret) throw new Error("没有签名密钥");
  const body = JSON.stringify({ runId: payload.runId, ...event });
  const signature = sign(secret, body);
  let lastError = null;
  for (let tryNo = 1; tryNo <= attempts; tryNo += 1) {
    try {
      const result = await post(payload.callbackUrl, body, signature);
      if (result && Number(result.status) >= 400) {
        const message = result.json?.error || `回调失败 HTTP ${result.status}`;
        throw new Error(String(message).slice(0, 300));
      }
      return result;
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error || "回调失败"));
      if (!isTransientAskFailure(lastError.message) || tryNo >= attempts) break;
      await sleep(200 * tryNo);
    }
  }
  throw lastError || new Error("回调失败");
}

export async function executeAsk(config, payload, deps = {}) {
  const git = deps.git || gitSync;
  const post =
    deps.post ||
    (async (url, body, signature) => {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Bugboard-Signature": `sha256=${signature}`,
        },
        body,
        redirect: "error",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const message = typeof json.error === "string" ? json.error : `回调失败 HTTP ${res.status}`;
        throw new Error(message);
      }
      return { status: res.status, json };
    });
  const launch = deps.spawnAgent || spawnAgent;
  if (!callbackAllowed(payload.callbackUrl, config.bugboardUrl || "")) {
    throw new Error("回调地址无效");
  }
  let seq = 0;
  const send = async (event) => {
    seq += 1;
    return postCallback(config, payload, { seq, ...event }, post);
  };
  const code = String(payload.project?.code || "");
  if (!/^[A-Z][A-Z0-9]{1,7}$/.test(code)) {
    await send({ kind: "failed", text: "项目缩写无效" }).catch(() => {});
    return { error: "项目缩写无效" };
  }
  let mirrorSha = "";
  let tableAnswer = "";
  let question = "";
  let mode = "";
  let beforeTree = null;
  let placedImages = [];
  let askRootDir = "";
  let workdir = "";
  let launched = false;
  const revertIfMutated = (report = true) => {
    if (!workdir || !beforeTree) {
      return { reverted: 0, headChanged: false, branchChanged: false, skippedBefore: 0 };
    }
    clearAskImages(askRootDir || workdir, placedImages, payload.runId);
    const rollback = revertAskMutations(workdir, beforeTree, git);
    if (report && rollback.headChanged || report && rollback.branchChanged) {
      console.error(`问答 ${code} #${payload.runId} 发现分支指针变化，未自动改动分支`);
    }
    return rollback;
  };
  const beforeAnswer = () => {
    if (launched) return;
    const rollback = revertIfMutated(false);
    if (rollback.reverted || rollback.headChanged || rollback.branchChanged) {
      console.log(
        `问答 ${code} #${payload.runId} 只读结束：原有改动 ${rollback.skippedBefore} 处保持不动，本次回退 ${rollback.reverted} 处`
      );
    }
  };
  try {
    const askRoot = assertAskRoot(config.askRoot);
    askRootDir = askRoot;
    const configured = config.projects?.[code] || config.projects?.[String(payload.project?.id || "")];
    const projectDir =
      typeof configured === "string" && configured.trim() && fs.existsSync(path.resolve(configured.trim()))
        ? fs.realpathSync(path.resolve(configured.trim()))
        : "";
    if (!projectDir) throw new Error("没有配置这个项目的目录");
    const dir = projectDir;
    workdir = dir;
    beforeTree = snapshotWorkingTree(dir, git);
    mirrorSha = readHeadSha(dir, git);
    await send({ kind: "status", text: "正在读取项目代码", mirrorSha });
    let prompt = String(payload.prompt || "");
    if (!prompt.trim()) throw new Error("缺少问题");
    question = questionFromPrompt(prompt);
    const graphPath = path.join(graphOutDir(askRoot, code), "graph.json");
    let queried = { text: "", files: [] };
    try {
      if (fs.existsSync(graphPath)) queried = queryCodeGraph({ graphPath, question });
    } catch (error) {
      console.error(`代码图谱查询失败 ${code}：${error instanceof Error ? error.message : error}`);
    }
    const hits = collectAskHits(dir, askSearchTerms(question), git);
    tableAnswer = draftAskAnswer({
      question,
      documents: documentsFromPrompt(prompt),
      featureMap: featureMapFromPrompt(prompt),
      graphFiles: queried.files,
      hits,
      excerpts: [interfaceLines(dir), manualExcerpts(dir, hits)].filter(Boolean).join("\n"),
    });
    const images = Array.isArray(payload.images) ? payload.images : [];
    mode = isFeatureMapPrompt(prompt)
      ? "map"
      : chooseAskPath({ question, imageCount: images.length, tableAnswer });
    if (mode === "table") {
      console.log(`问答 ${code} #${payload.runId} 快查`);
      await send({
        kind: "status",
        text: tableAnswer.startsWith("相关代码在这些文件") ? "正在查代码图谱" : "正在查应用里的入口",
        mirrorSha,
      });
      await send({ kind: "delta", text: tableAnswer, mirrorSha });
      await send({ kind: "done", text: tableAnswer, sessionId: "", mirrorSha });
      beforeAnswer();
      return { sha: mirrorSha, fast: true };
    }
    if (mode === "deep") {
      console.log(`问答 ${code} #${payload.runId} 对照代码`);
      await send({ kind: "status", text: "正在对照项目代码", mirrorSha });
      placedImages = await placeAskImages(askRoot, images, deps.fetch || fetch, config.bugboardUrl || "", payload.runId);
      prompt = appendDeepBrief({
        prompt,
        tableAnswer,
        imagePaths: placedImages,
        imagesOmitted: Boolean(payload.imagesOmitted) || placedImages.length < images.length,
        graphNote: queried.text,
      });
    } else {
      console.log(`问答 ${code} #${payload.runId} 功能地图`);
      await send({ kind: "status", text: "正在启动回答", mirrorSha });
    }
    const candidates = askAgentCandidates(payload.agents);
    let finished = { code: 1, stderr: "", aborted: false };
    let lastRollback = { reverted: 0, headChanged: false, branchChanged: false };
    let answer = "";
    let sessionId = "";
    let wrote = false;
    let errored = "";
    for (let index = 0; index < candidates.length; index += 1) {
      const candidate = candidates[index];
      const args = buildAskArgv({
        agent: candidate.kind,
        cwd: dir,
        prompt,
        sessionId: payload.sessionId || "",
      });
      let pending = "";
      let streamed = false;
      let flushTimer = null;
      const flush = async () => {
        if (!pending) return;
        const text = pending;
        pending = "";
        await send({ kind: "delta", text, mirrorSha });
      };
      const schedule = () => {
        if (flushTimer) return;
        const delay = streamed ? 200 : 0;
        streamed = true;
        flushTimer = setTimeout(() => {
          flushTimer = null;
          void flush();
        }, delay);
      };
      const launchEnv = askEnv(deps.env || process.env);
      if (candidate.kind === "hermes") launchEnv.TERMINAL_CWD = dir;
      let child;
      try {
        child = launch(args[0], args.slice(1), dir, launchEnv);
      } catch (error) {
        const name = candidate.name || AGENT_LABELS[candidate.kind] || candidate.kind;
        const message = error instanceof Error ? error.message : `${name} 无法启动`;
        errored = message;
        finished = { code: 1, stderr: message, aborted: false };
        const next = candidates[index + 1];
        if (next && isQuotaFailure(message, message, 1)) {
          console.log(`问答 ${code} #${payload.runId} ${name} 额度不足，切换到 ${next.name || next.kind}`);
          await send({
            kind: "status",
            text: `当前 Agent (${name}) 额度不足，正在自动切换到下一个 Agent...`,
            mirrorSha,
          });
          answer = "";
          sessionId = "";
          errored = "";
          continue;
        }
        throw new Error(message);
      }
      launched = true;
      try {
        finished = await readAgent(child, (line) => {
          const parsed = parseAskStreamLine(line);
          if (parsed.kind === "write") {
            wrote = true;
            const command = String(parsed.command || "").replace(/\s+/g, " ").slice(0, 120);
            console.log(`问答 ${code} #${payload.runId} 拒绝写入 ${parsed.name || ""} ${command}`.trim());
            return "abort";
          }
          if (parsed.kind === "text") {
            answer += parsed.text;
            pending += parsed.text;
            schedule();
          }
          if (parsed.kind === "status") void send({ kind: "status", text: parsed.text, mirrorSha });
          if (parsed.sessionId) sessionId = parsed.sessionId;
          if (parsed.kind === "error" && !errored) errored = parsed.text;
          if (parsed.kind === "result" && parsed.text) answer = parsed.text;
          return "";
        }, deps.agentTimeoutMs || (mode === "deep" ? 3 * 60 * 1000 : 4 * 60 * 1000));
      } catch (error) {
        const message = error instanceof Error ? error.message : "Agent 无法启动";
        finished = { code: 1, stderr: message, aborted: false };
        if (!errored) errored = message;
      }
      if (flushTimer) clearTimeout(flushTimer);
      await flush();
      launched = false;
      const rollback = revertIfMutated();
      lastRollback = rollback;
      if (wrote) {
        await send({ kind: "reverted", text: "这次没有回答。代码没有被改动。", mirrorSha });
        return { reverted: true, rollback: rollback.reverted };
      }
      if (rollback.headChanged || rollback.branchChanged) {
        await send({ kind: "reverted", text: "分支指针在问答期间发生变化，这次没有给出回答。", mirrorSha });
        return { reverted: true, rollback: rollback.reverted };
      }
      if (finished.aborted) break;
      const failureText = [errored, finished.stderr].filter(Boolean).join("\n");
      if (isQuotaFailure(answer, failureText, finished.code)) {
        const name = candidate.name || AGENT_LABELS[candidate.kind] || candidate.kind;
        const next = candidates[index + 1];
        if (!next) {
          await send({ kind: "failed", text: `${name} 额度不足，没有更多可切换的 Agent。`, mirrorSha });
          return { error: `${name} 额度不足` };
        }
        console.log(`问答 ${code} #${payload.runId} ${name} 额度不足，切换到 ${next.name || next.kind}`);
        await send({
          kind: "status",
          text: `当前 Agent (${name}) 额度不足，正在自动切换到下一个 Agent...`,
          mirrorSha,
        });
        answer = "";
        sessionId = "";
        errored = "";
        continue;
      }
      break;
    }
    const rollback = lastRollback;
    if (finished.aborted && mode === "deep") {
      const partial = rejectPromptEcho(answer).trim();
      const usablePartial = /判断[:：]\s*(已经决定不做|已经有了|建议报障|没有把握)\s*$/m.test(partial);
      const text = withFilingAdvice(question, usablePartial ? partial : fallbackAskAnswer(tableAnswer));
      await send({ kind: "delta", text, mirrorSha });
      await send({ kind: "done", text: usablePartial ? partial : fallbackAskAnswer(tableAnswer), sessionId: usablePartial ? sessionId : "", mirrorSha });
      return { sha: mirrorSha, fallback: true, rollback: rollback.reverted };
    }
    if (finished.aborted) {
      await send({ kind: "failed", text: explainAskFailure("回答超时"), mirrorSha });
      return { reverted: false, rollback: rollback.reverted };
    }
    answer = rejectPromptEcho(answer).trim();
    if (isTransientAskFailure(answer) || isTransientAskFailure(finished.stderr)) answer = "";
    answer = answer || fallbackAskAnswer(tableAnswer);
    if (!answer.trim()) throw new Error(errored || finished.stderr.trim().slice(0, 300) || "没有得到回答");
    answer = withFilingAdvice(question, answer);
    await send({ kind: "done", text: answer, sessionId, mirrorSha });
    return { sha: mirrorSha, sessionId, rollback: rollback.reverted };
  } catch (error) {
    const message = error instanceof Error ? error.message : "没有得到回答";
    if (launched) {
      launched = false;
      revertIfMutated();
    }
    if (tableAnswer && (mode === "deep" || mode === "map") && isTransientAskFailure(message)) {
      try {
        const text = withFilingAdvice(question, fallbackAskAnswer(tableAnswer));
        await send({ kind: "done", text, sessionId: "", mirrorSha });
        return { sha: mirrorSha, fallback: true };
      } catch {
        // 回退也发不出时，再按失败处理
      }
    }
    await send({ kind: "failed", text: explainAskFailure(message).slice(0, 300) }).catch(() => {});
    return { error: message };
  }
}
