#!/usr/bin/env node
/**
 * 本机叫醒入口。Bugboard 在报障进入待处理后 POST 到这里，
 * 校验签名后拉起 Cursor CLI（agent）或 ZCode。
 *
 * 配置：当前目录的 wake.config.json，环境变量可覆盖。
 * 只监听 127.0.0.1，除非配置 allowLan: true。
 *
 * 报障原文由 Bugboard 包在 <question> 里。本机默认 --mode plan，
 * 不带 --force / --yolo。要在项目目录里自动改文件，配置 applyEdits: true。
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  AGENT_LABELS,
  STANDARD_AGENT_ORDER,
  agentCanResume,
  callbackAllowed,
  isFeatureMapPrompt,
  isQuotaFailure,
} from "./ask-protocol.mjs";
import { enqueueAsk, executeAsk, gitSync } from "./ask-runner.mjs";
import { refreshProjectGraphs } from "./code-graph.mjs";

export const MAX_BODY_BYTES = 1_000_000;
export const MAX_PROMPT_CHARS = 60_000;

const ZCODE_PRESET = ["zcode", "-p", "{prompt}"];

export function readConfig(env = process.env, cwd = process.cwd()) {
  const file = path.resolve(cwd, "wake.config.json");
  let fromFile = {};
  if (fs.existsSync(file)) {
    fromFile = JSON.parse(fs.readFileSync(file, "utf8"));
  }
  const secrets = [
    ...(Array.isArray(fromFile.secrets) ? fromFile.secrets : []),
    ...(env.WAKE_SECRET ? [env.WAKE_SECRET] : []),
  ].filter((item) => typeof item === "string" && item.trim());
  return {
    listen: env.WAKE_LISTEN || fromFile.listen || "127.0.0.1:3099",
    agent: env.WAKE_AGENT || fromFile.agent || "cursor",
    argv: fromFile.argv || null,
    allowLan: env.WAKE_ALLOW_LAN === "1" || fromFile.allowLan === true,
    applyEdits: env.WAKE_APPLY_EDITS === "1" || fromFile.applyEdits === true,
    secrets,
    cwd: env.WAKE_CWD || fromFile.cwd || "",
    projects: fromFile.projects || {},
    askRoot: env.WAKE_ASK_ROOT || fromFile.askRoot || path.resolve(cwd, "ask-graphs"),
    bugboardUrl: env.BUGBOARD_URL || fromFile.bugboardUrl || "",
    releaseKey: env.BUGBOARD_RELEASE_KEY || fromFile.releaseKey || "",
    sessionFile: path.resolve(cwd, "wake.sessions.json"),
    runDir: path.resolve(cwd, "wake-runs"),
  };
}

export function sign(secret, body) {
  return createHmac("sha256", secret).update(body).digest("hex");
}

export function matchedSecret(secrets, body, header) {
  const got = Buffer.from(String(header || "").replace(/^sha256=/, ""));
  let found = "";
  for (const secret of secrets) {
    const expected = Buffer.from(sign(secret, body));
    if (expected.length === got.length && timingSafeEqual(expected, got)) found = secret;
  }
  return found;
}

export function signatureOk(secrets, body, header) {
  return Boolean(matchedSecret(secrets, body, header));
}

export function usableSessionId(value) {
  if (typeof value !== "string") return "";
  const id = value.trim();
  if (!/^[\w.][\w.-]{0,199}$/.test(id)) return "";
  return id;
}

export function sessionKey(projectCode, bugId) {
  return sessionKeyFor("bug.needs_agent", projectCode, bugId);
}

export function sessionKeyFor(event, projectCode, rawId) {
  const code = String(projectCode || "").trim();
  const id = String(rawId || "").trim();
  if (!/^[A-Z][A-Z0-9]{1,7}$/.test(code) || !/^\d{1,12}$/.test(id)) return "";
  const prefix = event === "capture.needs_organize" ? "capture" : "bug";
  return `${prefix}:${code}:${id}`;
}

const SHELLS = new Set([
  "sh",
  "bash",
  "zsh",
  "fish",
  "dash",
  "ksh",
  "csh",
  "tcsh",
  "osascript",
  "python",
  "python3",
  "node",
  "perl",
  "ruby",
]);

export function assertAgentCommand(command) {
  const value = String(command || "").trim();
  const simple = /^[\w.+@:-]{1,80}$/.test(value);
  const absolute = /^\/(?:usr|opt|homebrew|Users)\/[\w./+-]{1,180}$/.test(value);
  if ((!simple && !absolute) || value.split("/").includes("..")) {
    throw new Error("agent 命令无效");
  }
  const base = value.split("/").pop();
  if (SHELLS.has(base)) throw new Error("不能用这个命令当 agent");
  return value;
}

export function resolveAgents(payloadAgents, fallbackAgent) {
  const fallback = STANDARD_AGENT_ORDER.includes(fallbackAgent) ? fallbackAgent : "cursor";
  if (!Array.isArray(payloadAgents)) return [{ kind: fallback, command: "" }];
  const picked = [];
  for (const item of payloadAgents) {
    const kind = item?.kind === "command" ? "command" : STANDARD_AGENT_ORDER.includes(item?.kind) ? item.kind : "";
    if (!kind) continue;
    const command = typeof item?.command === "string" ? item.command.trim() : "";
    if (kind === "command" && !command) continue;
    picked.push({ kind, command });
  }
  return picked;
}

/** 容错：旧项目名单只存了 Cursor、ZCode 时，按优先级补齐 DSH、Hermes，保证都能接上。 */
export function withStandardAgents(agents) {
  const list = Array.isArray(agents) ? agents : [];
  const picked = [];
  for (const item of list) {
    const kind = item?.kind;
    if (!kind) continue;
    if (STANDARD_AGENT_ORDER.includes(kind) && picked.some((entry) => entry.kind === kind)) continue;
    picked.push(item);
  }
  for (const kind of STANDARD_AGENT_ORDER) {
    if (!picked.some((item) => item.kind === kind)) picked.push({ kind, command: "" });
  }
  return picked;
}

/** 叫醒候选：没有名单时按 Cursor、ZCode、DSH、Hermes 顺序；旧名单只存了两个时补齐剩余两个。 */
export function wakeAgentCandidates(payloadAgents, fallbackAgent = "cursor") {
  if (!Array.isArray(payloadAgents)) {
    return STANDARD_AGENT_ORDER.map((kind) => ({ kind, command: "" }));
  }
  const resolved = resolveAgents(payloadAgents, fallbackAgent);
  if (!resolved.length) return [];
  return withStandardAgents(resolved);
}

export function planAgentLaunches({ agents, job, applyEdits, vars, sessionId }) {
  const organize = job === "organize";
  return agents.map((item) => {
    if (item.kind === "command") {
      const command = assertAgentCommand(item.command);
      return { command, args: [vars.prompt] };
    }
    const args = buildLaunchArgv({
      agent: item.kind,
      argv: null,
      applyEdits: organize ? false : applyEdits,
      vars,
      sessionId: organize ? "" : sessionId,
    });
    return { command: args[0], args: args.slice(1) };
  });
}

export function readSession(file, key) {
  if (!key) return "";
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!data || typeof data !== "object" || Array.isArray(data)) return "";
    return usableSessionId(data[key]);
  } catch {
    return "";
  }
}

export function writeSession(file, key, sessionId) {
  const id = usableSessionId(sessionId);
  if (!key || !id) return;
  const next = Object.create(null);
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    if (data && typeof data === "object" && !Array.isArray(data)) {
      for (const [savedKey, savedId] of Object.entries(data)) {
        if (!/^(?:bug|capture):[A-Z][A-Z0-9]{1,7}:\d{1,12}$/.test(savedKey)) continue;
        const usable = usableSessionId(savedId);
        if (usable) next[savedKey] = usable;
      }
    }
  } catch {
    // 第一次写入
  }
  next[key] = id;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next));
  fs.renameSync(tmp, file);
}

export function takeSessionId(text) {
  const raw = String(text || "").trim();
  if (!raw) return "";
  try {
    return usableSessionId(JSON.parse(raw).session_id);
  } catch {
    return "";
  }
}

function workdirMsg(projectCode, withCode, withoutCode) {
  const code = typeof projectCode === "string" ? projectCode.trim() : "";
  return code ? withCode(code) : withoutCode;
}

export function assertWorkdir(cwd, projectCode = "") {
  if (!cwd || typeof cwd !== "string" || !cwd.trim()) {
    throw new Error(
      workdirMsg(
        projectCode,
        (code) => `没有配置项目 ${code} 的本地目录（wake.config.json 的 projects）`,
        "没有配置该项目的本地目录"
      )
    );
  }
  const notDir = workdirMsg(
    projectCode,
    (code) => `项目 ${code} 的工作目录不是文件夹`,
    "工作目录不是文件夹"
  );
  const abs = path.resolve(cwd);
  let real;
  try {
    if (!fs.statSync(abs).isDirectory()) throw new Error(notDir);
    real = fs.realpathSync(abs);
  } catch (error) {
    if (error instanceof Error && error.message === notDir) throw error;
    throw new Error(
      workdirMsg(projectCode, (code) => `项目 ${code} 的工作目录不存在`, "工作目录不存在")
    );
  }
  const home = fs.realpathSync(os.homedir());
  const root = path.parse(real).root;
  if (real === home || real === root) {
    throw new Error(
      workdirMsg(
        projectCode,
        (code) => `项目 ${code} 的工作目录不能是用户主目录或磁盘根目录`,
        "工作目录不能是用户主目录或磁盘根目录"
      )
    );
  }
  if (fs.existsSync(path.join(real, "wake.config.json"))) {
    throw new Error(
      workdirMsg(
        projectCode,
        (code) => `项目 ${code} 的工作目录里有叫醒密钥，请改到专用的项目目录`,
        "工作目录里有叫醒密钥，请改到专用的项目目录"
      )
    );
  }
  return real;
}

function fillArgv(template, vars) {
  return template.map((part) =>
    String(part)
      .replaceAll("{prompt}", vars.prompt)
      .replaceAll("{cwd}", vars.cwd)
      .replaceAll("{bugId}", vars.bugId)
      .replaceAll("{publicId}", vars.publicId)
      .replaceAll("{projectCode}", vars.projectCode)
      .replaceAll("{session}", vars.session)
  );
}

function isAutoApprove(part) {
  return part === "--force" || part === "--yolo" || part === "-f" || part.startsWith("--force=") || part.startsWith("--yolo=");
}

function modeAt(argv, index) {
  const part = argv[index];
  if (part === "--mode") return { value: argv[index + 1] || "", width: 2 };
  if (typeof part === "string" && part.startsWith("--mode=")) {
    return { value: part.slice("--mode=".length), width: 1 };
  }
  return null;
}

export function buildLaunchArgv({ agent, argv, applyEdits, vars, sessionId }) {
  const kind = STANDARD_AGENT_ORDER.includes(agent) ? agent : "cursor";
  const session = usableSessionId(sessionId);
  const filledVars = { ...vars, session };
  const custom = Array.isArray(argv) && argv.length > 0;

  if (custom) {
    const args = fillArgv(argv, filledVars);
    if (args[0] !== "agent" && args[0] !== "cursor-agent") return args;
    return finalizeCursorLaunch(args, { applyEdits, custom, session, cwd: vars.cwd, prompt: vars.prompt });
  }

  if (kind === "zcode") {
    const args = [
      "zcode",
      "-p",
      vars.prompt,
      "--mode",
      applyEdits ? "yolo" : "guarded",
      "--json",
      "--no-color",
      "--cwd",
      vars.cwd,
    ];
    if (!applyEdits) args.push("--disallowed-tools", "Write,Edit,Bash");
    if (agentCanResume("zcode", session)) args.push("--resume", session);
    return args;
  }

  if (kind === "dsh") {
    const args = [
      "dsh",
      "--profile",
      "headless",
      "--json",
      "--permission-mode",
      applyEdits ? "workspace-write" : "read-only",
      "--approval-policy",
      "never",
    ];
    if (agentCanResume("dsh", session)) args.push("--session-id", session);
    args.push(vars.prompt);
    return args;
  }

  if (kind === "hermes") {
    const args = [
      "hermes",
      "chat",
      "-q",
      vars.prompt,
      "--oneshot",
      "--format",
      "stream-json",
      "--in",
      vars.cwd,
    ];
    if (applyEdits) args.push("--yolo");
    else args.push("-t", "web,file");
    if (agentCanResume("hermes", session)) args.push("--resume", session);
    return args;
  }

  const args = [
    "agent",
    "-p",
    "--trust",
    "--sandbox",
    "enabled",
    "--output-format",
    "json",
    "--workspace",
    vars.cwd,
  ];
  const cursorSession = agentCanResume("cursor", session) ? session : "";
  return finalizeCursorLaunch(args, {
    applyEdits,
    custom: false,
    session: cursorSession,
    cwd: vars.cwd,
    prompt: vars.prompt,
  });
}

function finalizeCursorLaunch(args, { applyEdits, custom, session, cwd, prompt }) {
  if (!applyEdits) {
    const kept = [];
    for (let i = 0; i < args.length; i += 1) {
      if (isAutoApprove(args[i])) continue;
      const mode = modeAt(args, i);
      if (mode) {
        i += mode.width - 1;
        continue;
      }
      kept.push(args[i]);
    }
    args = kept;
    if (!args.includes("--plan")) args.splice(1, 0, "--mode", "plan");
  } else if (!custom && !args.some(isAutoApprove)) {
    args.splice(1, 0, "--force");
  }

  if (session && !args.includes("--resume") && !args.some((part) => String(part).startsWith("--resume="))) {
    args.splice(1, 0, "--resume", session);
  }
  const hasWorkspace = args.some(
    (part) => part === "--workspace" || String(part).startsWith("--workspace=")
  );
  if (!hasWorkspace) args.splice(1, 0, "--workspace", cwd);
  if (!args.includes(prompt)) args.push(prompt);
  return args;
}

export const AGENT_STARTUP_WINDOW_MS = 1500;

export function startAgent(command, args, cwd, logFile, onExit, opts = {}) {
  const startupMs = Number.isFinite(Number(opts.startupMs))
    ? Math.max(0, Number(opts.startupMs))
    : AGENT_STARTUP_WINDOW_MS;
  return new Promise((resolve, reject) => {
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    const out = fs.createWriteStream(logFile);
    const err = fs.createWriteStream(logFile.replace(/\.json$/, ".err"));
    let child;
    try {
      child = spawn(command, args, { cwd, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      out.end();
      err.end();
      reject(error instanceof Error ? error : new Error(`${command} 无法启动`));
      return;
    }
    let stdoutTail = "";
    let stderrTail = "";
    const appendTail = (tail, chunk) => `${tail}${chunk.toString("utf8")}`.slice(-8000);
    child.stdout?.on("data", (chunk) => {
      stdoutTail = appendTail(stdoutTail, chunk);
    });
    child.stderr?.on("data", (chunk) => {
      stderrTail = appendTail(stderrTail, chunk);
    });
    child.stdout?.pipe(out);
    child.stderr?.pipe(err);

    let settled = false;
    let delivered = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.unref();
      resolve(child.pid);
    }, startupMs);

    const reasonFor = (code, signal) => {
      const exit = code ?? (signal ? 1 : 1);
      const merged = [stderrTail, stdoutTail].filter(Boolean).join("\n").trim();
      const snippet = merged.replace(/\s+/g, " ").slice(-300);
      if (exit !== 0 && isQuotaFailure("", stderrTail, exit)) {
        return new Error(`${command} 额度不足（退出码 ${exit}）${snippet ? `：${snippet}` : ""}`);
      }
      if (exit === 0) return null;
      return new Error(`${command} 退出码 ${exit}${snippet ? `：${snippet}` : ""}`);
    };

    const notify = (error) => {
      if (delivered) return false;
      delivered = true;
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(error);
      } else if (typeof opts.onFail === "function") {
        try {
          opts.onFail(error);
        } catch (callbackError) {
          console.error(callbackError instanceof Error ? callbackError.message : callbackError);
        }
      }
      return true;
    };

    child.once("error", (error) => {
      notify(new Error(`${command} 无法启动：${error instanceof Error ? error.message : error}`));
    });
    child.once("close", (code, signal) => {
      if (delivered) return;
      const failure = reasonFor(code, signal);
      if (failure) {
        notify(failure);
        return;
      }
      const done = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(child.pid);
        }
        if (typeof onExit === "function") {
          try {
            onExit();
          } catch (callbackError) {
            console.error(callbackError instanceof Error ? callbackError.message : callbackError);
          }
        }
      };
      if (out.closed || out.writableFinished) done();
      else out.once("close", done);
    });
  });
}

function send(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function rememberLater(logFile, sessionFile, key) {
  return () => {
    try {
      const text = fs.readFileSync(logFile, "utf8").slice(0, 8_000_000);
      const sessionId = takeSessionId(text);
      if (sessionId) writeSession(sessionFile, key, sessionId);
    } catch {
      // 进程没有留下可解析的 JSON
    }
  };
}

export function createWakeServer(config) {
  return createServer(async (req, res) => {
    if (req.method !== "POST" || (req.url || "").split("?")[0] !== "/wake") {
      send(res, 404, { error: "不存在" });
      return;
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        send(res, 413, { error: "请求过大" });
        return;
      }
      chunks.push(chunk);
    }
    const raw = Buffer.concat(chunks).toString("utf8");
    if (!signatureOk(config.secrets, raw, req.headers["x-bugboard-signature"])) {
      send(res, 401, { error: "签名不对" });
      return;
    }
    let payload;
    try {
      payload = JSON.parse(raw);
    } catch {
      send(res, 400, { error: "不是 JSON" });
      return;
    }
    if (payload.event === "dispatch.test") {
      console.log(`测试叫醒 ${payload.project?.code || ""} ${payload.project?.name || ""}`);
      send(res, 200, { ok: true, spawned: false });
      return;
    }
    if (payload.event === "release.queued") {
      try {
        if (typeof config.spawnRelease === "function") config.spawnRelease(payload);
        else {
          // 本机 runner 领队列表并部署；同时叫醒发布 Agent 做复核（需要拦住时 release_hold）。
          spawnReleaseRunner();
          void Promise.resolve()
            .then(() => spawnImmediateReleaseAgent(config, payload))
            .catch((error) => {
              console.error(error instanceof Error ? error.message : error);
            });
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : "没有拉起发布任务";
        send(res, 500, { error: message });
        return;
      }
      send(res, 202, { ok: true, spawned: true });
      return;
    }
    if (payload.event === "project.graph") {
      const code = String(payload.project?.code || "");
      send(res, 202, { ok: true, spawned: true });
      void refreshProjectGraphs(config, [payload.project || { code }], gitSync, { publishOnSkip: true }).catch((error) => {
        console.error(error instanceof Error ? error.message : error);
      });
      return;
    }
    if (payload.event === "project.ask") {
      const callbackUrl = String(payload.callbackUrl || "");
      if (!callbackAllowed(callbackUrl, config.bugboardUrl || "")) {
        send(res, 400, { error: "回调地址无效" });
        return;
      }
      const code = String(payload.project?.code || "project");
      const callbackSecret = matchedSecret(config.secrets, raw, req.headers["x-bugboard-signature"]);
      send(res, 202, { ok: true, spawned: true });
      const run = config.executeAsk || ((cfg, body) => executeAsk(cfg, body));
      const lane = isFeatureMapPrompt(payload.prompt) ? "map" : "user";
      void enqueueAsk(code, () => Promise.resolve(run({ ...config, callbackSecret }, payload)), lane).catch((error) => {
        console.error(error instanceof Error ? error.message : error);
      });
      return;
    }
    if (payload.event === "ask.needs_optimize" || payload.event === "ask.optimize_revert") {
      const callbackUrl = String(payload.callbackUrl || "");
      if (!callbackAllowed(callbackUrl, config.bugboardUrl || "")) {
        send(res, 400, { error: "回调地址无效" });
        return;
      }
      let cwd;
      try {
        cwd = typeof config.optimizeWorkdir === "function" ? config.optimizeWorkdir() : optimizeWorkdir();
      } catch (error) {
        send(res, 500, { error: error instanceof Error ? error.message : "找不到问答规则" });
        return;
      }
      const prompt = String(payload.prompt || "");
      if (payload.event === "ask.needs_optimize" && !prompt.trim()) {
        send(res, 400, { error: "缺少 prompt" });
        return;
      }
      if (prompt.length > MAX_PROMPT_CHARS) {
        send(res, 413, { error: "提示词过长" });
        return;
      }
      const callbackSecret = matchedSecret(config.secrets, raw, req.headers["x-bugboard-signature"]);
      send(res, 202, { ok: true, spawned: true });
      const run = config.executeOptimize || executeOptimize;
      void Promise.resolve(run({ ...config, callbackSecret }, payload, cwd)).catch((error) => {
        console.error(error instanceof Error ? error.message : error);
      });
      return;
    }
    if (payload.event !== "bug.needs_agent" && payload.event !== "capture.needs_organize") {
      send(res, 400, { error: "不认识的事件" });
      return;
    }
    const organize = payload.event === "capture.needs_organize";
    const code = String(payload.project?.code || "");
    const configured = config.projects[code] || config.projects[String(payload.project?.id || "")] || config.cwd;
    let cwd;
    try {
      cwd = assertWorkdir(configured, code);
    } catch (error) {
      const message = error instanceof Error ? error.message : "工作目录无效";
      send(res, 500, { error: message });
      return;
    }
    const prompt = String(payload.prompt || "");
    if (!prompt.trim()) {
      send(res, 400, { error: "缺少 prompt" });
      return;
    }
    if (prompt.length > MAX_PROMPT_CHARS) {
      send(res, 413, { error: "提示词过长" });
      return;
    }
    const bugId = String(payload.bug?.id || "");
    const captureId = String(payload.capture?.id || "");
    const key = sessionKeyFor(payload.event, code, organize ? captureId : bugId);
    const sessionId = organize ? "" : readSession(config.sessionFile, key);
    const vars = {
      prompt,
      cwd,
      bugId,
      publicId: String(payload.bug?.publicId || ""),
      projectCode: code,
    };
    const candidates = Array.isArray(payload.agents)
      ? wakeAgentCandidates(payload.agents, config.agent)
      : organize || !config.argv
        ? wakeAgentCandidates(undefined, config.agent)
        : resolveAgents(undefined, config.agent);
    let launches;
    let launchNames;
    try {
      if (Array.isArray(payload.agents) || organize || !config.argv) {
        launches = planAgentLaunches({
          agents: candidates,
          job: organize ? "organize" : "fix",
          applyEdits: organize ? false : config.applyEdits,
          vars,
          sessionId: organize ? "" : sessionId,
        });
      } else {
        const args = buildLaunchArgv({
          agent: config.agent,
          argv: config.argv,
          applyEdits: config.applyEdits,
          vars,
          sessionId,
        });
        launches = [{ command: args[0], args: args.slice(1) }];
      }
      launchNames = candidates.map((item) =>
        item.kind === "command" ? item.command || "自定义命令" : AGENT_LABELS[item.kind] || item.kind || item.command
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "agent 无效";
      send(res, 400, { error: message });
      return;
    }
    if (!launches.length) {
      send(res, 200, { ok: true, spawned: false });
      return;
    }
    if (launches.length === 1 && config.argv && launchNames.length > 1) launchNames = [launchNames[0]];
    const logStem = `${code || "project"}-${organize ? `cap-${captureId || "na"}` : bugId || "na"}`.replace(
      /[^\w.-]+/g,
      "_"
    );
    const logNameFor = (index) =>
      launches.length === 1 ? `${logStem}.json` : `${logStem}-${index + 1}.json`;
    const targetLabel = vars.publicId || captureId || vars.bugId;
    const labelFor = (index) => launchNames[index] || launches[index]?.command || `Agent ${index + 1}`;
    const spawnAgent = typeof config.startAgent === "function" ? config.startAgent : startAgent;
    const tried = new Set();
    let switchChain = Promise.resolve();

    const launchNextFrom = (startIndex, previousName = "") => {
      if (startIndex >= launches.length) {
        console.error(`${previousName || "Agent"} 失败，没有更多可切换的 Agent ${targetLabel}`);
        return;
      }
      switchChain = switchChain.then(async () => {
        for (let index = startIndex; index < launches.length; index += 1) {
          if (tried.has(index)) continue;
          const launch = launches[index];
          const logName = logNameFor(index);
          try {
            const pid = await spawnAgent(
              launch.command,
              launch.args,
              cwd,
              path.join(config.runDir, logName),
              rememberLater(path.join(config.runDir, logName), config.sessionFile, key),
              { onFail: (error) => onCandidateFailure(index, error) }
            );
            console.log(
              previousName
                ? `已切换 ${previousName} → ${labelFor(index)} pid=${pid} ${targetLabel} cwd=${cwd}`
                : `已拉起 ${launch.command} pid=${pid} ${targetLabel} cwd=${cwd}`
            );
            return;
          } catch (error) {
            tried.add(index);
            const message = error instanceof Error ? error.message : "拉起失败";
            console.error(previousName ? `${labelFor(index)} 未能接替：${message}` : message);
            previousName = labelFor(index);
          }
        }
        console.error(`所有 Agent 都拉起失败 ${targetLabel}`);
      });
      return switchChain;
    };

    const onCandidateFailure = (index, error) => {
      if (tried.has(index)) return;
      tried.add(index);
      const failedName = labelFor(index);
      const failure = error instanceof Error ? error.message : String(error || "退出失败");
      console.error(`${failedName} 失败，正在切换到下一个 Agent：${failure}`);
      void launchNextFrom(index + 1, failedName);
    };

    let lastError = "拉起失败";
    for (let index = 0; index < launches.length; index += 1) {
      const launch = launches[index];
      const logName = logNameFor(index);
      try {
        const pid = await spawnAgent(
          launch.command,
          launch.args,
          cwd,
          path.join(config.runDir, logName),
          rememberLater(path.join(config.runDir, logName), config.sessionFile, key),
          { onFail: (error) => onCandidateFailure(index, error) }
        );
        console.log(`已拉起 ${launch.command} pid=${pid} ${targetLabel} cwd=${cwd}`);
        send(res, 202, { ok: true, spawned: true, pid, agent: launch.command });
        return;
      } catch (error) {
        tried.add(index);
        lastError = error instanceof Error ? error.message : "拉起失败";
        console.error(lastError);
      }
    }
    send(res, 500, { error: lastError });
  });
}

export const OPTIMIZE_PATHS = [
  ".cursor/skills/ask-before-report/SKILL.md",
  "src/lib/ask-core.ts",
  "scripts/ask-protocol.mjs",
];

export function optimizeWorkdir(moduleUrl = import.meta.url) {
  const root = path.resolve(path.dirname(fileURLToPath(moduleUrl)), "..");
  const skill = path.join(root, ".cursor/skills/ask-before-report/SKILL.md");
  const protocol = path.join(root, "scripts/ask-protocol.mjs");
  if (!fs.existsSync(skill) || !fs.existsSync(protocol)) {
    throw new Error("这台代码机上找不到问答规则，不能优化");
  }
  return fs.realpathSync(root);
}

export function interpretOptimizeGit({ id, exitCode, subject, sha, worktreeDiff }) {
  const wanted = `ask-optimize #${id}`;
  const committed = String(subject || "").startsWith(wanted) && /^[0-9a-f]{7,40}$/.test(String(sha || ""));
  const diff = String(worktreeDiff || "").trim().slice(0, 180000);
  if (exitCode && !diff && !committed) {
    return { kind: "failed", diff: "", commitSha: "", revertSha: "", detail: `处理 Agent 退出码 ${exitCode}` };
  }
  if (!diff) {
    return {
      kind: "done",
      diff: "",
      commitSha: committed ? sha : "",
      revertSha: "",
      detail: "处理结束，问答规则这几处没有改动",
    };
  }
  const note = committed ? `已提交 ${String(sha).slice(0, 7)}` : "改动还在工作区，尚未形成这次优化的提交";
  const extra = exitCode ? `。进程退出码 ${exitCode}` : "";
  return { kind: "done", diff, commitSha: committed ? sha : "", revertSha: "", detail: `${note}${extra}` };
}

export function revertGitArgs(commitSha) {
  if (!/^[0-9a-f]{7,40}$/.test(String(commitSha || ""))) return null;
  return ["revert", "--no-edit", String(commitSha)];
}

function gitText(cwd, args, input) {
  const result = spawnSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    input,
    timeout: 20000,
  });
  return { code: result.status ?? 1, text: `${result.stdout || ""}${result.stderr || ""}` };
}

export function readOptimizeOutcome(cwd, id, exitCode) {
  const log = gitText(cwd, ["log", "-1", "--format=%H%n%s"]);
  if (log.code !== 0) {
    return { kind: "failed", diff: "", commitSha: "", revertSha: "", detail: "这台代码机上的问答目录不是 git 仓库" };
  }
  const [sha = "", subject = ""] = log.text.split("\n");
  const wanted = subject.trim().startsWith(`ask-optimize #${id}`);
  const shown = wanted
    ? gitText(cwd, ["show", "--format=", "HEAD", "--", ...OPTIMIZE_PATHS])
    : gitText(cwd, ["diff", "HEAD", "--", ...OPTIMIZE_PATHS]);
  return interpretOptimizeGit({
    id,
    exitCode,
    subject: subject.trim(),
    sha: sha.trim(),
    worktreeDiff: shown.text,
  });
}

function runToExit(command, args, cwd) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, stdio: "ignore" });
    child.once("error", () => resolve(1));
    child.once("exit", (code) => resolve(code ?? 1));
  });
}

async function postOptimize(url, secret, body) {
  const raw = JSON.stringify(body);
  await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Bugboard-Signature": `sha256=${sign(secret, raw)}`,
    },
    body: raw,
  });
}

export async function executeOptimize(config, payload, cwd) {
  const id = Number(payload.optimizationId);
  const secret = config.callbackSecret || "";
  const callbackUrl = String(payload.callbackUrl || "");
  let outcome;
  if (payload.event === "ask.optimize_revert") {
    const sha = String(payload.commitSha || "");
    const args = revertGitArgs(sha);
    if (args) {
      const reverted = gitText(cwd, args);
      if (reverted.code !== 0) {
        outcome = {
          kind: "failed",
          diff: String(payload.diff || ""),
          commitSha: sha,
          revertSha: "",
          detail: reverted.text.trim().slice(0, 300) || "回滚提交失败",
        };
      } else {
        const head = gitText(cwd, ["rev-parse", "HEAD"]);
        outcome = {
          kind: "reverted",
          diff: String(payload.diff || ""),
          commitSha: sha,
          revertSha: head.text.trim(),
          detail: "已撤回这次提交",
        };
      }
    } else if (String(payload.diff || "").trim()) {
      const applied = gitText(cwd, ["apply", "--reverse", "--whitespace=nowarn", "-"], String(payload.diff));
      outcome = applied.code
        ? {
            kind: "failed",
            diff: String(payload.diff),
            commitSha: "",
            revertSha: "",
            detail: applied.text.trim().slice(0, 300) || "补丁无法反向应用",
          }
        : {
            kind: "reverted",
            diff: String(payload.diff),
            commitSha: "",
            revertSha: "",
            detail: "已按记下的差异回滚",
          };
    } else {
      outcome = { kind: "failed", diff: "", commitSha: "", revertSha: "", detail: "没有可回滚的改动" };
    }
  } else {
    const prompt = String(payload.prompt || "");
    const args = buildLaunchArgv({
      agent: STANDARD_AGENT_ORDER.includes(config.agent) ? config.agent : "cursor",
      argv: null,
      applyEdits: true,
      vars: { prompt, cwd, bugId: String(id), publicId: "", projectCode: "ASK", session: "" },
      sessionId: "",
    });
    const exitCode = await runToExit(args[0], args.slice(1), cwd);
    outcome = readOptimizeOutcome(cwd, id, exitCode);
  }
  await postOptimize(callbackUrl, secret, { optimizationId: id, ...outcome });
}

export function spawnReleaseRunner() {
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "release-runner.mjs");
  if (!fs.existsSync(script)) throw new Error("找不到发布任务脚本");
  const child = spawn(process.execPath, [script], {
    detached: true,
    stdio: "ignore",
    cwd: process.cwd(),
    env: process.env,
  });
  child.unref();
}

export function immediateReleasePrompt(project) {
  const code = String(project?.code || "").trim() || "项目";
  const name = String(project?.name || "").trim() || code;
  return [
    `你是 Bugboard 的发布 Agent。项目「${name}」（${code}）刚在变更页点了「立即发布」。`,
    "本机发布任务已入队并会执行部署。请立刻复核该项目待发布改动（MCP list_pending_release）。",
    "测试或断言还能补上时调用 release_hold；必须撤回时用 git revert，再 release_return。",
    "不要调用 run_release、confirm_fix、start_fix、submit_fix、withdraw_fix。",
    "部署由本机发布任务完成时，不要重复 mark_released；若发布任务失败且你确认已上线，再用 mark_released 收尾。",
    "和问答、修复用同一套项目检出与分支；不要为了问答另拷 worktree。",
    "只处理这一个项目。做完用中文简短说明结果。",
  ].join("\n");
}

/** 变更页「立即发布」时拉起发布 Agent（与本机 release-runner 并行；部署仍以 runner 为准）。 */
export function spawnImmediateReleaseAgent(config, payload) {
  const code = String(payload?.project?.code || "");
  const configured = config.projects?.[code] || config.projects?.[String(payload?.project?.id || "")] || config.cwd;
  const cwd = assertWorkdir(configured, code);
  fs.mkdirSync(config.runDir, { recursive: true });
  const prompt = immediateReleasePrompt(payload?.project || {});
  const args = buildLaunchArgv({
    agent: STANDARD_AGENT_ORDER.includes(config.agent) ? config.agent : "cursor",
    argv: config.argv,
    applyEdits: true,
    vars: {
      prompt,
      cwd,
      bugId: "",
      publicId: "",
      projectCode: code,
      session: "",
    },
    sessionId: "",
  });
  const logName = `release-${code || "project"}-${payload?.dispatchId || "na"}`.replace(/[^\w.-]+/g, "_");
  return startAgent(args[0], args.slice(1), cwd, path.join(config.runDir, `${logName}.json`)).then((pid) => {
    console.log(`已拉起发布 Agent ${args[0]} pid=${pid} ${code} cwd=${cwd}`);
    return pid;
  });
}

function main() {
  const config = readConfig();
  if (config.secrets.length === 0) {
    console.error("wake.config.json 里要有 secrets，或设置 WAKE_SECRET");
    process.exit(1);
  }
  const [host, portText] = config.listen.includes(":")
    ? [config.listen.slice(0, config.listen.lastIndexOf(":")), config.listen.slice(config.listen.lastIndexOf(":") + 1)]
    : ["127.0.0.1", config.listen];
  const port = Number(portText);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(`端口无效：${config.listen}`);
    process.exit(1);
  }
  const bindHost = host || "127.0.0.1";
  if (bindHost !== "127.0.0.1" && bindHost !== "localhost" && !config.allowLan) {
    console.error("默认只监听 127.0.0.1。要给 Docker 或局域网用，在配置里写 allowLan: true");
    process.exit(1);
  }
  const server = createWakeServer(config);
  server.listen(port, bindHost, () => {
    console.log(`叫醒服务监听 http://${bindHost}:${port}/wake`);
    console.log(`Agent：${config.agent}。项目目录：${Object.keys(config.projects).join(", ") || config.cwd || "（还没配）"}`);
    console.log(`代码图谱目录：${config.askRoot}`);
    setInterval(() => {
      void syncAskProjects(config);
    }, 24 * 60 * 60 * 1000).unref();
    console.log(
      config.applyEdits
        ? "已允许在项目目录里自动改文件（--force，仍限制在该目录和沙箱里）。"
        : "默认只读分析（--mode plan），不会自动改文件。要改代码，在 wake.config.json 里写 \"applyEdits\": true。"
    );
    void syncAskProjects(config);
  });
}

async function syncAskProjects(config) {
  if (!config.bugboardUrl || !config.releaseKey) return;
  try {
    const res = await fetch(`${String(config.bugboardUrl).replace(/\/$/, "")}/api/projects`, {
      headers: { Authorization: `Bearer ${config.releaseKey}` },
    });
    if (!res.ok) {
      console.error(`同步项目清单失败 HTTP ${res.status}`);
      return;
    }
    const data = await res.json();
    const projects = Array.isArray(data.projects)
      ? data.projects.map((item) => ({
          code: item.code,
          githubUrl: item.github_url,
          defaultBranch: item.default_branch,
        }))
      : [];
    await resumeQueuedAsks(config);
    void refreshProjectGraphs(config, projects, gitSync).catch((error) => {
      console.error(error instanceof Error ? error.message : "更新代码图谱失败");
    });
  } catch (error) {
    console.error(error instanceof Error ? error.message : "核对提问和代码图谱失败");
  }
}

async function resumeQueuedAsks(config) {
  const res = await fetch(`${String(config.bugboardUrl).replace(/\/$/, "")}/api/ask/pending`, {
    method: "POST",
    headers: { Authorization: `Bearer ${config.releaseKey}` },
  });
  if (!res.ok) return;
  const data = await res.json();
  for (const job of Array.isArray(data.jobs) ? data.jobs : []) {
    await executeAsk(config, job);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
