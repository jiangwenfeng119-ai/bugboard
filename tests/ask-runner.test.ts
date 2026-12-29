import { createHmac } from "node:crypto";
import { EventEmitter } from "events";
import fs from "fs";
import { spawnSync } from "child_process";
import os from "os";
import path from "path";
import { describe, expect, it } from "vitest";
import { enqueueAsk, executeAsk } from "../scripts/ask-runner.mjs";

function gitOk(stdout = "") {
  return { code: 0, stdout, stderr: "" };
}

function gitRepo(root: string) {
  fs.mkdirSync(path.join(root, "EMH"), { recursive: true });
  const dir = path.join(root, "EMH");
  const run = (args: string[]) => {
    const res = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    if (res.error) throw res.error;
    return res;
  };
  run(["init", "-q"]);
  run(["config", "user.email", "test@example.com"]);
  run(["config", "user.name", "Test"]);
  fs.writeFileSync(path.join(dir, "base.txt"), "base\n");
  run(["add", "."]);
  run(["commit", "-qm", "init"]);
  fs.mkdirSync(path.join(dir, ".git"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".git", "FETCH_HEAD"), "fresh\n");
  return dir;
}

function commitAll(root: string) {
  const dir = path.join(root, "EMH");
  const run = (args: string[]) => {
    const res = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    if (res.error) throw res.error;
    return res;
  };
  run(["add", "."]);
  run(["commit", "-qm", "update"]);
}

function askConfig(root: string, extra: Record<string, unknown> = {}) {
  fs.mkdirSync(path.join(root, "EMH"), { recursive: true });
  return { askRoot: root, projects: { EMH: path.join(root, "EMH") }, ...extra };
}

describe("ask runner", () => {
  it("kills the agent and reports a revert when a write tool appears", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ask-root-"));
    const events: { kind?: string; text?: string }[] = [];
    const child = new EventEmitter() as EventEmitter & {
      stdout: EventEmitter;
      stderr: EventEmitter;
      kill: (signal?: string) => void;
    };
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => child.emit("close", 0);
    const git = (_cwd: string, args: string[]) => {
      if (args[0] === "rev-parse" && args[1] === "HEAD") return gitOk("abc1234\n");
      return gitOk();
    };
    const pending = executeAsk(
      {
        ...askConfig(root),
        bugboardUrl: "http://127.0.0.1:3080",
        secrets: ["whsec_test"],
      },
      {
        runId: 4,
        callbackUrl: "http://127.0.0.1:3080/api/ask/callback",
        prompt: "请根据当前工作区里的代码列出功能模块和用户入口。\n<question>\n只回答\n</question>",
        project: {
          code: "EMH",
          githubUrl: "https://github.com/acme/emh",
          defaultBranch: "release/1.0",
        },
      },
      {
        git,
        post: async (_url: string, body: string) => {
          events.push(JSON.parse(body));
          return { status: 200, json: { skip: false } };
        },
        spawnAgent: () => {
          setImmediate(() => {
            child.stdout.emit(
              "data",
              `${JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "先看" }] } })}\n`
            );
            child.stdout.emit(
              "data",
              `${JSON.stringify({ type: "tool_call", tool_call: { name: "Write", args: { path: "a.ts" } } })}\n`
            );
          });
          return child;
        },
      }
    );
    const result = await pending;
    expect(result.reverted).toBe(true);
    expect(events.some((event) => event.kind === "reverted")).toBe(true);
    expect(events.some((event) => event.kind === "done")).toBe(false);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("answers a pure menu question from the route table without launching the agent", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ask-root-"));
    const dir = gitRepo(root);
    fs.mkdirSync(path.join(dir, "docs"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "docs", "admin-user-manual-zh.md"),
      ["| 页面 | 说明 |", "| --- | --- |", "| `/task-center/attendance` | **考勤打卡**（公司围栏上下班） |"].join("\n")
    );
    commitAll(root);
    const events: { kind?: string; text?: string }[] = [];
    let launched = false;
    const result = await executeAsk({ ...askConfig(root), bugboardUrl: "http://127.0.0.1:3080", secrets: ["whsec_test"] }, {
      runId: 8,
      callbackUrl: "http://127.0.0.1:3080/api/ask/callback",
      prompt: "<question>\n考勤打卡在哪里\n</question>",
      project: { code: "EMH", githubUrl: "https://github.com/acme/emh", defaultBranch: "release/1.0" },
    }, {
      post: async (_url: string, body: string, signature: string) => {
        events.push(JSON.parse(body));
        expect(signature).toBe(createHmac("sha256", "whsec_test").update(body).digest("hex"));
        return { status: 200, json: { skip: false } };
      },
      spawnAgent: () => {
        launched = true;
        throw new Error("不应该启动代理");
      },
    });
    expect(result).toMatchObject({ fast: true });
    expect(launched).toBe(false);
    const done = events.find((event) => event.kind === "done");
    expect(done?.text).toContain("页面「考勤打卡」（/task-center/attendance）");
    expect(done?.text).toContain("判断：已经有了");
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("sends code-semantic questions to the agent even when the table has a match", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ask-root-"));
    const dir = gitRepo(root);
    fs.mkdirSync(path.join(dir, "docs"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "docs", "admin-user-manual-zh.md"),
      ["| 页面 | 说明 |", "| --- | --- |", "| `/task-center/attendance` | **考勤打卡**（公司围栏上下班） |"].join("\n")
    );
    commitAll(root);
    let launched = false;
    const child = new EventEmitter() as EventEmitter & {
      stdout: EventEmitter;
      stderr: EventEmitter;
      kill: (signal?: string) => void;
    };
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => child.emit("close", 0);
    await executeAsk({ ...askConfig(root), bugboardUrl: "http://127.0.0.1:3080", secrets: ["whsec_test"] }, {
      runId: 10,
      callbackUrl: "http://127.0.0.1:3080/api/ask/callback",
      prompt: "<question>\n开采购退货单里面，采购渠道可以自己编辑吗\n</question>",
      project: { code: "EMH", githubUrl: "https://github.com/acme/emh", defaultBranch: "release/1.0" },
    }, {
      post: async () => ({ status: 200, json: { skip: false } }),
      spawnAgent: () => {
        launched = true;
        setImmediate(() => {
          child.stdout.emit("data", `${JSON.stringify({ type: "result", result: "判断：已经有了" })}\n`);
          child.emit("close", 0);
        });
        return child;
      },
    });
    expect(launched).toBe(true);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("reads a menu table that sits far below the top of the manual", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ask-root-"));
    const dir = path.join(root, "EMH");
    fs.mkdirSync(path.join(dir, "docs"), { recursive: true });
    fs.mkdirSync(path.join(dir, ".git"), { recursive: true });
    fs.writeFileSync(path.join(dir, ".git", "FETCH_HEAD"), "fresh\n");
    const lines = Array.from({ length: 120 }, () => "");
    lines.push("| `/task-center/attendance` | **考勤打卡**（公司围栏上下班） |");
    fs.writeFileSync(path.join(dir, "docs", "admin-user-manual-zh.md"), lines.join("\n"));
    const events: { kind?: string; text?: string }[] = [];
    const git = (_cwd: string, args: string[]) => {
      if (args[0] === "rev-parse" && args[1] === "--is-inside-work-tree") return gitOk("true\n");
      if (args[0] === "remote") return gitOk("https://github.com/acme/emh\n");
      if (args[0] === "rev-parse" && args[1] === "--abbrev-ref") return gitOk("release/1.0\n");
      if (args[0] === "status") return gitOk("");
      if (args[0] === "rev-parse" && args[1] === "HEAD") return gitOk("abc1234\n");
      if (args[0] === "ls-files") return gitOk("docs/admin-user-manual-zh.md\n");
      if (args[0] === "grep") return gitOk("docs/admin-user-manual-zh.md:121:考勤打卡\n");
      return gitOk();
    };
    await executeAsk(
      {
        ...askConfig(root),
        bugboardUrl: "http://127.0.0.1:3080",
        secrets: ["whsec_test"],
        callbackSecret: "whsec_test",
      },
      {
        runId: 9,
        callbackUrl: "http://127.0.0.1:3080/api/ask/callback",
        prompt: "<question>\n考勤打卡在哪里\n</question>",
        project: { code: "EMH", githubUrl: "https://github.com/acme/emh", defaultBranch: "release/1.0" },
      },
      {
        git,
        post: async (_url: string, body: string) => {
          events.push(JSON.parse(body));
          return { status: 200, json: { skip: false } };
        },
        spawnAgent: () => {
          throw new Error("不应该启动代理");
        },
      }
    );
    const done = events.find((event) => event.kind === "done");
    expect(done?.text).toContain("页面「考勤打卡」（/task-center/attendance）");
    expect(done?.text).toContain("判断：已经有了");
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("uses the configured project workdir when present instead of a separate ask mirror", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ask-root-"));
    const real = fs.mkdtempSync(path.join(os.tmpdir(), "real-repo-"));
    fs.mkdirSync(path.join(real, ".git"));
    const events: { kind?: string; text?: string }[] = [];
    let cwd = "";
    const child = new EventEmitter() as EventEmitter & {
      stdout: EventEmitter;
      stderr: EventEmitter;
      kill: (signal?: string) => void;
    };
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => child.emit("close", 0);
    const git = (_cwd: string, cmd: string[]) => {
      if (cmd[0] === "rev-parse" && cmd[1] === "HEAD") return gitOk("abc1234\n");
      return gitOk();
    };
    const pending = executeAsk(
      {
        askRoot: root,
        bugboardUrl: "http://127.0.0.1:3080",
        secrets: ["whsec_test"],
        callbackSecret: "whsec_test",
        projects: { EMH: real },
      },
      {
        runId: 31,
        callbackUrl: "http://127.0.0.1:3080/api/ask/callback",
        prompt: "<question>\n按钮没反应\n</question>",
        project: { code: "EMH", githubUrl: "https://github.com/acme/emh", defaultBranch: "release/1.0" },
      },
      {
        git,
        post: async (_url: string, body: string) => {
          events.push(JSON.parse(body));
          return { status: 200, json: { skip: false } };
        },
        spawnAgent: (_command: string, _argv: string[], workdir: string) => {
          cwd = workdir;
          setImmediate(() => {
            child.stdout.emit(
              "data",
              `${JSON.stringify({ type: "result", result: "停用没有反应。\n判断：建议报障" })}\n`
            );
            child.emit("close", 0);
          });
          return child;
        },
      }
    );
    const result = await pending;
    expect(result).toMatchObject({ sha: "abc1234" });
    expect(cwd).toBe(fs.realpathSync(real));
    expect(events.some((event) => event.kind === "status" && event.text === "正在读取项目代码")).toBe(true);
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(real, { recursive: true, force: true });
  });

  it("checks a defect in the configured project directory", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ask-root-"));
    const real = fs.mkdtempSync(path.join(os.tmpdir(), "real-repo-"));
    fs.mkdirSync(path.join(real, ".git"));
    const events: { kind?: string; text?: string }[] = [];
    let cwd = "";
    let args: string[] = [];
    const child = new EventEmitter() as EventEmitter & {
      stdout: EventEmitter;
      stderr: EventEmitter;
      kill: (signal?: string) => void;
    };
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => child.emit("close", 0);
    const git = (_cwd: string, cmd: string[]) => {
      if (cmd[0] === "rev-parse" && cmd[1] === "HEAD") return gitOk("abc1234\n");
      return gitOk();
    };
    const pending = executeAsk(
      {
        ...askConfig(root, { projects: { EMH: real } }),
        bugboardUrl: "http://127.0.0.1:3080",
        secrets: ["whsec_test"],
        callbackSecret: "whsec_test",
      },
      {
        runId: 21,
        callbackUrl: "http://127.0.0.1:3080/api/ask/callback",
        prompt: "<question>\n按钮没反应\n</question>",
        project: { code: "EMH", githubUrl: "https://github.com/acme/emh", defaultBranch: "release/1.0" },
      },
      {
        git,
        post: async (_url: string, body: string) => {
          events.push(JSON.parse(body));
          return { status: 200, json: { skip: false } };
        },
        spawnAgent: (command: string, argv: string[], workdir: string) => {
          cwd = workdir;
          args = [command, ...argv];
          setImmediate(() => {
            child.stdout.emit(
              "data",
              `${JSON.stringify({ type: "result", result: "停用没有反应。\n判断：建议报障" })}\n`
            );
            child.emit("close", 0);
          });
          return child;
        },
      }
    );
    const result = await pending;
    expect(result).toMatchObject({ sha: "abc1234" });
    expect(cwd).toBe(fs.realpathSync(real));
    expect(args).toContain("--mode");
    expect(args[args.indexOf("--mode") + 1]).toBe("ask");
    expect(args).toContain("--workspace");
    expect(args[args.indexOf("--workspace") + 1]).toBe(cwd);
    expect(args).not.toContain("--force");
    expect(args.join("\n")).toContain("只读当前工作区里的代码");
    expect(events.some((event) => event.kind === "status" && event.text === "正在对照项目代码")).toBe(true);
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(real, { recursive: true, force: true });
  });

  it("sends images into the mirror inbox and still checks a menu question", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ask-root-"));
    let prompt = "";
    const child = new EventEmitter() as EventEmitter & {
      stdout: EventEmitter;
      stderr: EventEmitter;
      kill: (signal?: string) => void;
    };
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => child.emit("close", 0);
    const git = (_cwd: string, cmd: string[]) => {
      if (cmd[0] === "rev-parse" && cmd[1] === "HEAD") return gitOk("abc1234\n");
      return gitOk();
    };
    await executeAsk(
      {
        ...askConfig(root),
        bugboardUrl: "http://127.0.0.1:3080",
        secrets: ["whsec_test"],
        callbackSecret: "whsec_test",
      },
      {
        runId: 22,
        callbackUrl: "http://127.0.0.1:3080/api/ask/callback",
        prompt: "<question>\n用户手册在哪里\n</question>",
        images: [{ name: "shot.png", url: "http://127.0.0.1:3080/api/ask-images/22/shot.png?t=1" }],
        project: { code: "EMH", githubUrl: "https://github.com/acme/emh", defaultBranch: "release/1.0" },
      },
      {
        git,
        fetch: async () => ({ ok: true, arrayBuffer: async () => Uint8Array.from([1, 2, 3]) }),
        post: async () => ({ status: 200, json: { skip: false } }),
        spawnAgent: (_command: string, argv: string[]) => {
          prompt = argv[argv.length - 1] || "";
          expect(fs.existsSync(path.join(root, ".ask-inbox", "run-22", "shot.png"))).toBe(true);
          expect(fs.existsSync(path.join(root, "EMH", ".ask-inbox"))).toBe(false);
          setImmediate(() => {
            child.stdout.emit(
              "data",
              `${JSON.stringify({ type: "result", result: "截图是帮助页。\n判断：已经有了" })}\n`
            );
            child.emit("close", 0);
          });
          return child;
        },
      }
    );
    expect(prompt).toContain(path.join(root, ".ask-inbox", "run-22", "shot.png"));
    expect(fs.existsSync(path.join(root, ".ask-inbox"))).toBe(false);
    expect(fs.existsSync(path.join(root, "EMH", ".ask-inbox"))).toBe(false);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("falls back to the table answer when the model is briefly unavailable", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ask-root-"));
    const events: { kind?: string; text?: string }[] = [];
    const child = new EventEmitter() as EventEmitter & {
      stdout: EventEmitter;
      stderr: EventEmitter;
      kill: (signal?: string) => void;
    };
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => child.emit("close", 0);
    const git = (_cwd: string, cmd: string[]) => {
      if (cmd[0] === "rev-parse" && cmd[1] === "HEAD") return gitOk("abc1234\n");
      return gitOk();
    };
    const result = await executeAsk(
      {
        ...askConfig(root),
        bugboardUrl: "http://127.0.0.1:3080",
        secrets: ["whsec_test"],
        callbackSecret: "whsec_test",
      },
      {
        runId: 25,
        callbackUrl: "http://127.0.0.1:3080/api/ask/callback",
        prompt: "<question>\n按钮没反应\n</question>",
        project: { code: "EMH", githubUrl: "https://github.com/acme/emh", defaultBranch: "release/1.0" },
      },
      {
        git,
        post: async (_url: string, body: string) => {
          events.push(JSON.parse(body));
          return { status: 200, json: { skip: false } };
        },
        spawnAgent: () => {
          setImmediate(() => {
            child.stderr.emit("data", "Error: [unavailable] read ETIMEDOUT\n");
            child.stdout.emit(
              "data",
              `${JSON.stringify({ type: "result", result: "Error: [unavailable] read ETIMEDOUT" })}\n`
            );
            child.emit("close", 0);
          });
          return child;
        },
      }
    );
    expect(result).toMatchObject({ sha: "abc1234" });
    const done = events.find((event) => event.kind === "done");
    expect(done?.text).toContain("这是现有功能坏了");
    expect(done?.text).toContain("判断：建议报障");
    expect(done?.text).not.toMatch(/ETIMEDOUT|fetch failed/);
    expect(events.some((event) => event.kind === "failed")).toBe(false);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("falls back to the table answer when the agent reports HTTP 503 as a retriable error", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ask-root-"));
    const events: { kind?: string; text?: string }[] = [];
    const child = new EventEmitter() as EventEmitter & {
      stdout: EventEmitter;
      stderr: EventEmitter;
      kill: (signal?: string) => void;
    };
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => child.emit("close", 0);
    const git = (_cwd: string, cmd: string[]) => {
      if (cmd[0] === "rev-parse" && cmd[1] === "HEAD") return gitOk("abc1234\n");
      return gitOk();
    };
    const result = await executeAsk(
      {
        ...askConfig(root),
        bugboardUrl: "http://127.0.0.1:3080",
        secrets: ["whsec_test"],
        callbackSecret: "whsec_test",
      },
      {
        runId: 26,
        callbackUrl: "http://127.0.0.1:3080/api/ask/callback",
        prompt: "<question>\n按钮没反应\n</question>",
        project: { code: "EMH", githubUrl: "https://github.com/acme/emh", defaultBranch: "release/1.0" },
      },
      {
        git,
        post: async (_url: string, body: string) => {
          events.push(JSON.parse(body));
          return { status: 200, json: { skip: false } };
        },
        spawnAgent: () => {
          setImmediate(() => {
            child.stderr.emit("data", "Error: RetriableError: [unavailable] HTTP 503\n");
            child.stdout.emit(
              "data",
              `${JSON.stringify({ type: "result", result: "Error: RetriableError: [unavailable] HTTP 503" })}\n`
            );
            child.emit("close", 0);
          });
          return child;
        },
      }
    );
    expect(result).toMatchObject({ sha: "abc1234" });
    const done = events.find((event) => event.kind === "done");
    expect(done?.text).toContain("这是现有功能坏了");
    expect(done?.text).toContain("判断：建议报障");
    expect(done?.text).not.toMatch(/RetriableError|HTTP 503/);
    expect(events.some((event) => event.kind === "failed")).toBe(false);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("retries a flaky callback and then falls back instead of showing fetch failed", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ask-root-"));
    const events: { kind?: string; text?: string }[] = [];
    let posts = 0;
    const git = (_cwd: string, cmd: string[]) => {
      if (cmd[0] === "rev-parse" && cmd[1] === "HEAD") return gitOk("abc1234\n");
      return gitOk();
    };
    const result = await executeAsk(
      {
        ...askConfig(root),
        bugboardUrl: "http://127.0.0.1:3080",
        secrets: ["whsec_test"],
        callbackSecret: "whsec_test",
      },
      {
        runId: 26,
        callbackUrl: "http://127.0.0.1:3080/api/ask/callback",
        prompt: "<question>\n按钮没反应\n</question>",
        project: { code: "EMH", githubUrl: "https://github.com/acme/emh", defaultBranch: "release/1.0" },
      },
      {
        git,
        post: async (_url: string, body: string) => {
          posts += 1;
          const event = JSON.parse(body) as { kind?: string; text?: string };
          if (event.kind === "status" && posts < 3) throw new Error("fetch failed");
          events.push(event);
          return { status: 200, json: { skip: false } };
        },
        spawnAgent: () => {
          const child = new EventEmitter() as EventEmitter & {
            stdout: EventEmitter;
            stderr: EventEmitter;
            kill: (signal?: string) => void;
          };
          child.stdout = new EventEmitter();
          child.stderr = new EventEmitter();
          child.kill = () => child.emit("close", 0);
          setImmediate(() => {
            child.stdout.emit("data", `${JSON.stringify({ type: "result", result: "判断：建议报障" })}\n`);
            child.emit("close", 0);
          });
          return child;
        },
      }
    );
    expect(result).toMatchObject({ sha: "abc1234" });
    expect(posts).toBeGreaterThanOrEqual(3);
    expect(events.some((event) => event.kind === "done")).toBe(true);
    expect(events.some((event) => event.kind === "failed" && event.text === "fetch failed")).toBe(false);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("returns the table answer when the mirror check runs out of time", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ask-root-"));
    const events: { kind?: string; text?: string }[] = [];
    const child = new EventEmitter() as EventEmitter & {
      stdout: EventEmitter;
      stderr: EventEmitter;
      kill: (signal?: string) => void;
    };
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => child.emit("close", 0);
    const git = (_cwd: string, cmd: string[]) => {
      if (cmd[0] === "rev-parse" && cmd[1] === "HEAD") return gitOk("abc1234\n");
      return gitOk();
    };
    const result = await executeAsk(
      {
        ...askConfig(root),
        bugboardUrl: "http://127.0.0.1:3080",
        secrets: ["whsec_test"],
        callbackSecret: "whsec_test",
      },
      {
        runId: 23,
        callbackUrl: "http://127.0.0.1:3080/api/ask/callback",
        prompt: "<question>\n按钮没反应\n</question>",
        project: { code: "EMH", githubUrl: "https://github.com/acme/emh", defaultBranch: "release/1.0" },
      },
      {
        agentTimeoutMs: 30,
        git,
        post: async (_url: string, body: string) => {
          events.push(JSON.parse(body));
          return { status: 200, json: { skip: false } };
        },
        spawnAgent: () => child,
      }
    );
    expect(result).toMatchObject({ fallback: true });
    const done = events.find((event) => event.kind === "done");
    expect(done?.text).toContain("代码对照没有在时限内完成。");
    expect(done?.text).toContain("这是现有功能坏了");
    expect(done?.text).toContain("判断：建议报障");
    expect(events.some((event) => event.kind === "reverted")).toBe(false);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("keeps a partial mirror answer when the deep check times out", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ask-root-"));
    const events: { kind?: string; text?: string }[] = [];
    const child = new EventEmitter() as EventEmitter & {
      stdout: EventEmitter;
      stderr: EventEmitter;
      kill: (signal?: string) => void;
    };
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => child.emit("close", 0);
    const git = (_cwd: string, cmd: string[]) => {
      if (cmd[0] === "rev-parse" && cmd[1] === "HEAD") return gitOk("abc1234\n");
      return gitOk();
    };
    const result = await executeAsk(
      {
        ...askConfig(root),
        bugboardUrl: "http://127.0.0.1:3080",
        secrets: ["whsec_test"],
        callbackSecret: "whsec_test",
      },
      {
        runId: 24,
        callbackUrl: "http://127.0.0.1:3080/api/ask/callback",
        prompt: "<question>\n如果0成本商品进行调拨是不是不会成功\n</question>",
        project: { code: "EMH", githubUrl: "https://github.com/acme/emh", defaultBranch: "release/1.0" },
      },
      {
        agentTimeoutMs: 80,
        git,
        post: async (_url: string, body: string) => {
          events.push(JSON.parse(body));
          return { status: 200, json: { skip: false } };
        },
        spawnAgent: () => {
          setImmediate(() => {
            child.stdout.emit(
              "data",
              `${JSON.stringify({
                type: "result",
                result: "现在可以这样做：\n调拨允许 0 成本商品\n判断：已经有了",
              })}\n`,
            );
          });
          return child;
        },
      },
    );
    expect(result).toMatchObject({ fallback: true });
    const done = events.find((event) => event.kind === "done");
    expect(done?.text).toContain("判断：已经有了");
    expect(done?.text).toContain("调拨允许 0 成本商品");
    expect(done?.text).not.toContain("代码对照没有在时限内完成。");
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("preserves pre-existing developer edits and only rolls back agent mutations", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ask-root-"));
    const dir = gitRepo(root);
    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    fs.writeFileSync(path.join(dir, "src", "tracked.ts"), "original\n");
    fs.writeFileSync(path.join(dir, "src", "clean.ts"), "clean\n");
    commitAll(root);
    const beforeHead = spawnSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).stdout.trim();
    fs.writeFileSync(path.join(dir, "src", "tracked.ts"), "dev dirty\n");
    fs.writeFileSync(path.join(dir, "src", "developer-untracked.ts"), "dev untracked\n");
    const child = new EventEmitter() as EventEmitter & {
      stdout: EventEmitter;
      stderr: EventEmitter;
      kill: (signal?: string) => void;
    };
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => child.emit("close", 0);
    const result = await executeAsk(
      { ...askConfig(root), bugboardUrl: "http://127.0.0.1:3080", secrets: ["whsec_test"] },
      {
        runId: 41,
        callbackUrl: "http://127.0.0.1:3080/api/ask/callback",
        prompt: "<question>\n按钮没反应\n</question>",
        project: { code: "EMH", githubUrl: "https://github.com/acme/emh", defaultBranch: "release/1.0" },
      },
      {
        post: async () => ({ status: 200, json: { skip: false } }),
        spawnAgent: () => {
          setImmediate(() => {
            fs.writeFileSync(path.join(dir, "src", "tracked.ts"), "agent changed dirty\n");
            fs.writeFileSync(path.join(dir, "src", "clean.ts"), "agent changed clean\n");
            fs.writeFileSync(path.join(dir, "src", "agent-new.ts"), "agent new untracked\n");
            child.stdout.emit(
              "data",
              `${JSON.stringify({ type: "result", result: "判断：建议报障" })}\n`
            );
            child.emit("close", 0);
          });
          return child;
        },
      }
    );
    expect(result.sha).toBe(beforeHead);
    expect(fs.readFileSync(path.join(dir, "src", "clean.ts"), "utf8")).toBe("clean\n");
    expect(fs.existsSync(path.join(dir, "src", "agent-new.ts"))).toBe(false);
    expect(fs.readFileSync(path.join(dir, "src", "developer-untracked.ts"), "utf8")).toBe("dev untracked\n");
    // 原本已有脏状态的文件跳过清理，不会重置成 HEAD
    expect(fs.readFileSync(path.join(dir, "src", "tracked.ts"), "utf8")).toBe("agent changed dirty\n");
    const afterHead = spawnSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).stdout.trim();
    expect(afterHead).toBe(beforeHead);
    const branch = spawnSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: dir, encoding: "utf8" }).stdout.trim();
    expect(branch).not.toBe("HEAD");
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("answers directly in a dirty, diverged, non-default-branch checkout without syncing", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ask-root-"));
    const dir = gitRepo(root);
    spawnSync("git", ["remote", "add", "origin", "git@github.com:acme/emh.git"], { cwd: dir, encoding: "utf8" });
    fs.writeFileSync(path.join(dir, "developer-edit.ts"), "dev dirty\n");
    fs.writeFileSync(path.join(dir, "tracked-untracked.ts"), "dev untracked\n");
    const child = new EventEmitter() as EventEmitter & {
      stdout: EventEmitter;
      stderr: EventEmitter;
      kill: (signal?: string) => void;
    };
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => child.emit("close", 0);
    const calls: string[][] = [];
    const git = (_cwd: string, cmd: string[]) => {
      calls.push(cmd);
      if (cmd[0] === "rev-parse" && cmd[1] === "HEAD") return gitOk("abc1234\n");
      if (cmd[0] === "status") return gitOk(" M developer-edit.ts\n");
      return gitOk();
    };
    const events: { kind?: string; text?: string }[] = [];
    const result = await executeAsk(
      { ...askConfig(root), bugboardUrl: "http://127.0.0.1:3080", secrets: ["whsec_test"], callbackSecret: "whsec_test" },
      {
        runId: 78,
        callbackUrl: "http://127.0.0.1:3080/api/ask/callback",
        prompt: "<question>\n按钮没反应\n</question>",
        project: { code: "EMH", githubUrl: "https://github.com/acme/emh", defaultBranch: "main" },
      },
      {
        git,
        post: async (_url: string, body: string) => {
          events.push(JSON.parse(body));
          return { status: 200, json: { skip: false } };
        },
        spawnAgent: () => {
          setImmediate(() => {
            child.stdout.emit("data", `${JSON.stringify({ type: "result", result: "这是现有功能坏了。\n判断：建议报障" })}\n`);
            child.emit("close", 0);
          });
          return child;
        },
      }
    );
    expect(result).toMatchObject({ sha: "abc1234" });
    expect(calls.some((cmd) => ["fetch", "pull", "checkout", "reset", "clean"].includes(cmd[0]))).toBe(false);
    expect(fs.readFileSync(path.join(dir, "developer-edit.ts"), "utf8")).toBe("dev dirty\n");
    expect(fs.readFileSync(path.join(dir, "tracked-untracked.ts"), "utf8")).toBe("dev untracked\n");
    expect(events.some((event) => event.kind === "probe")).toBe(false);
    expect(events.some((event) => event.kind === "done")).toBe(true);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("answers even when the checkout has no commits or remote", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ask-root-"));
    const dir = spawnSync("mktemp", ["-d"], { encoding: "utf8" }).stdout.trim();
    const repo = path.join(dir, "EMH");
    fs.mkdirSync(repo, { recursive: true });
    spawnSync("git", ["init", "-q"], { cwd: repo, encoding: "utf8" });
    const child = new EventEmitter() as EventEmitter & {
      stdout: EventEmitter;
      stderr: EventEmitter;
      kill: (signal?: string) => void;
    };
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => child.emit("close", 0);
    const git = (_cwd: string, cmd: string[]) => {
      if (cmd[0] === "rev-parse" && cmd[1] === "HEAD") return { code: 128, stdout: "", stderr: "no head" };
      return gitOk();
    };
    const events: { kind?: string; text?: string }[] = [];
    const result = await executeAsk(
      { askRoot: root, projects: { EMH: repo }, bugboardUrl: "http://127.0.0.1:3080", secrets: ["whsec_test"], callbackSecret: "whsec_test" },
      {
        runId: 79,
        callbackUrl: "http://127.0.0.1:3080/api/ask/callback",
        prompt: "<question>\n按钮没反应\n</question>",
        project: { code: "EMH", githubUrl: "", defaultBranch: "" },
      },
      {
        git,
        post: async (_url: string, body: string) => {
          events.push(JSON.parse(body));
          return { status: 200, json: { skip: false } };
        },
        spawnAgent: () => {
          setImmediate(() => {
            child.stdout.emit("data", `${JSON.stringify({ type: "result", result: "这是现有功能坏了。\n判断：建议报障" })}\n`);
            child.emit("close", 0);
          });
          return child;
        },
      }
    );
    expect(result).toMatchObject({ sha: "" });
    expect(events.some((event) => event.kind === "done")).toBe(true);
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("never resets the branch, never writes exclude, and keeps images outside the checkout", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ask-root-"));
    const dir = gitRepo(root);
    fs.writeFileSync(path.join(dir, "tracked.txt"), "dev dirty\n");
    const headBefore = spawnSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).stdout.trim();
    const branchBefore = spawnSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: dir, encoding: "utf8" }).stdout.trim();
    const exclusion = path.join(dir, ".git", "info", "exclude");
    const excludeBefore = fs.existsSync(exclusion) ? fs.readFileSync(exclusion, "utf8") : "";
    const child = new EventEmitter() as EventEmitter & {
      stdout: EventEmitter;
      stderr: EventEmitter;
      kill: (signal?: string) => void;
    };
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => child.emit("close", 0);
    let launchedPrompt = "";
    await executeAsk(
      { ...askConfig(root), bugboardUrl: "http://127.0.0.1:3080", secrets: ["whsec_test"] },
      {
        runId: 77,
        callbackUrl: "http://127.0.0.1:3080/api/ask/callback",
        prompt: "<question>\n审批页面在哪呢\n</question>",
        images: [{ name: "shot.png", url: "http://127.0.0.1:3080/api/ask-images/77/shot.png" }],
        project: { code: "EMH", githubUrl: "https://github.com/acme/emh", defaultBranch: "release/1.0" },
      },
      {
        fetch: async () => ({ ok: true, arrayBuffer: async () => Uint8Array.from([1, 2, 3]) }),
        post: async () => ({ status: 200, json: { skip: false } }),
        spawnAgent: (_command: string, argv: string[]) => {
          launchedPrompt = argv[argv.length - 1] || "";
          expect(fs.existsSync(path.join(root, ".ask-inbox", "run-77", "shot.png"))).toBe(true);
          expect(fs.existsSync(path.join(dir, ".ask-inbox"))).toBe(false);
          setImmediate(() => {
            fs.writeFileSync(path.join(dir, "tracked.txt"), "agent changed\n");
            child.stdout.emit("data", `${JSON.stringify({ type: "result", result: "判断：已经有了" })}\n`);
            child.emit("close", 0);
          });
          return child;
        },
      }
    );
    expect(launchedPrompt).toContain(path.join(root, ".ask-inbox", "run-77", "shot.png"));
    expect(fs.existsSync(path.join(root, ".ask-inbox"))).toBe(false);
    expect(fs.existsSync(path.join(dir, ".ask-inbox"))).toBe(false);
    expect(fs.readFileSync(path.join(dir, "tracked.txt"), "utf8")).toBe("agent changed\n");
    expect(spawnSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).stdout.trim()).toBe(headBefore);
    expect(spawnSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: dir, encoding: "utf8" }).stdout.trim()).toBe(branchBefore);
    expect(fs.existsSync(exclusion) ? fs.readFileSync(exclusion, "utf8") : "").toBe(excludeBefore);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("does not make a user question wait for the feature map", async () => {
    let releaseMap: () => void = () => {};
    const mapGate = new Promise<void>((resolve) => {
      releaseMap = resolve;
    });
    const map = enqueueAsk("EMH", () => mapGate, "map");
    let userRan = false;
    await enqueueAsk("EMH", async () => {
      userRan = true;
    });
    expect(userRan).toBe(true);
    let mapDone = false;
    void map.then(() => {
      mapDone = true;
    });
    await Promise.resolve();
    expect(mapDone).toBe(false);
    releaseMap();
    await map;
  });

  it("switches to the next agent when the first one exhausts its quota", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ask-root-"));
    const dir = gitRepo(root);
    const events: { kind?: string; text?: string }[] = [];
    const launched: string[][] = [];
    const makeChild = (fn: (child: EventEmitter) => void) => {
      const child = new EventEmitter() as EventEmitter & {
        stdout: EventEmitter;
        stderr: EventEmitter;
        kill: (signal?: string) => void;
      };
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = () => child.emit("close", 0);
      setImmediate(() => fn(child));
      return child;
    };
    const git = (_cwd: string, args: string[]) => {
      if (args[0] === "rev-parse" && args[1] === "HEAD") return gitOk("abc1234\n");
      return gitOk();
    };
    const result = await executeAsk(
      {
        ...askConfig(root),
        bugboardUrl: "http://127.0.0.1:3080",
        secrets: ["whsec_test"],
        callbackSecret: "whsec_test",
      },
      {
        runId: 61,
        callbackUrl: "http://127.0.0.1:3080/api/ask/callback",
        prompt: "<question>\n按钮没反应\n</question>",
        project: { code: "EMH", githubUrl: "https://github.com/acme/emh", defaultBranch: "release/1.0" },
        agents: [
          { kind: "cursor", command: "" },
          { kind: "zcode", command: "" },
        ],
      },
      {
        git,
        post: async (_url: string, body: string) => {
          events.push(JSON.parse(body));
          return { status: 200, json: { skip: false } };
        },
        spawnAgent: (command: string, argv: string[]) => {
          launched.push([command, ...argv]);
          if (command === "agent") {
            return makeChild((child) => {
              child.stderr.emit("data", "ActionRequiredError: Monthly additional usage limit reached\n");
              child.emit("close", 75);
            });
          }
          return makeChild((child) => {
            child.stdout.emit(
              "data",
              `${JSON.stringify({ type: "model.streaming", payload: { kind: "text_delta", delta: "按钮绑定缺少处理。" } })}\n`
            );
            child.stdout.emit(
              "data",
              `${JSON.stringify({ type: "turn.completed", payload: { resultType: "success" } })}\n`
            );
            child.emit("close", 0);
          });
        },
      }
    );
    expect(result).toMatchObject({ sha: "abc1234" });
    expect(launched).toHaveLength(2);
    expect(launched[0][0]).toBe("agent");
    expect(launched[1][0]).toBe("zcode");
    expect(launched[1]).toContain("--mode");
    expect(launched[1][launched[1].indexOf("--mode") + 1]).toBe("guarded");
    expect(launched[1]).toContain("Write,Edit,Bash");
    expect(events.some((event) => event.kind === "status" && event.text === "当前 Agent (本机 Cursor) 额度不足，正在自动切换到下一个 Agent...")).toBe(true);
    const done = events.find((event) => event.kind === "done");
    expect(done?.text).toContain("按钮绑定缺少处理。");
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("passes the project directory to hermes through TERMINAL_CWD", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ask-root-"));
    const dir = gitRepo(root);
    const events: { kind?: string; text?: string }[] = [];
    let hermesCwd = "";
    let hermesEnv: Record<string, string> = {};
    const child = new EventEmitter() as EventEmitter & {
      stdout: EventEmitter;
      stderr: EventEmitter;
      kill: (signal?: string) => void;
    };
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => child.emit("close", 0);
    const git = (_cwd: string, args: string[]) => {
      if (args[0] === "rev-parse" && args[1] === "HEAD") return gitOk("abc1234\n");
      return gitOk();
    };
    const result = await executeAsk(
      {
        ...askConfig(root),
        bugboardUrl: "http://127.0.0.1:3080",
        secrets: ["whsec_test"],
        callbackSecret: "whsec_test",
      },
      {
        runId: 62,
        callbackUrl: "http://127.0.0.1:3080/api/ask/callback",
        prompt: "<question>\n按钮没反应\n</question>",
        project: { code: "EMH", githubUrl: "https://github.com/acme/emh", defaultBranch: "release/1.0" },
        agents: [{ kind: "hermes", command: "" }],
      },
      {
        git,
        post: async (_url: string, body: string) => {
          events.push(JSON.parse(body));
          return { status: 200, json: { skip: false } };
        },
        spawnAgent: (command: string, argv: string[], cwd: string, env: Record<string, string>) => {
          if (command === "agent") {
            setImmediate(() => child.emit("close", 75));
            return child;
          }
          if (command === "zcode") {
            setImmediate(() => child.emit("close", 75));
            return child;
          }
          if (command === "dsh") {
            setImmediate(() => child.emit("close", 75));
            return child;
          }
          hermesCwd = cwd;
          hermesEnv = env;
          setImmediate(() => {
            child.stdout.emit(
              "data",
              `${JSON.stringify({ type: "final", payload: { text: "Hermes 回答。\n判断：建议报障" } })}\n`
            );
            child.emit("close", 0);
          });
          return child;
        },
      }
    );
    expect(result).toMatchObject({ sha: "abc1234" });
    expect(hermesCwd).toBe(fs.realpathSync(dir));
    expect(hermesEnv.TERMINAL_CWD).toBe(fs.realpathSync(dir));
    const done = events.find((event) => event.kind === "done");
    expect(done?.text).toContain("Hermes 回答。");
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("does not stream the Cursor prompt echo while the agent is still reading code", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ask-root-"));
    gitRepo(root);
    const events: { kind?: string; text?: string }[] = [];
    const git = (_cwd: string, args: string[]) => {
      if (args[0] === "rev-parse" && args[1] === "HEAD") return gitOk("abc1234\n");
      return gitOk();
    };
    await executeAsk(
      {
        ...askConfig(root),
        bugboardUrl: "http://127.0.0.1:3080",
        secrets: ["whsec_test"],
        callbackSecret: "whsec_test",
      },
      {
        runId: 62,
        callbackUrl: "http://127.0.0.1:3080/api/ask/callback",
        prompt: "你是这个项目的只读助手。\n<question>\n入口在哪\n</question>",
        project: { code: "EMH", githubUrl: "https://github.com/acme/emh", defaultBranch: "release/1.0" },
        agents: [{ kind: "cursor", command: "" }],
      },
      {
        git,
        post: async (_url: string, body: string) => {
          events.push(JSON.parse(body));
          return { status: 200, json: { skip: false } };
        },
        spawnAgent: () => {
          const child = new EventEmitter() as EventEmitter & {
            stdout: EventEmitter;
            stderr: EventEmitter;
            kill: (signal?: string) => void;
          };
          child.stdout = new EventEmitter();
          child.stderr = new EventEmitter();
          child.kill = () => child.emit("close", 0);
          setImmediate(() => {
            const lines = [
              {
                type: "user",
                message: {
                  role: "user",
                  content: [{ type: "text", text: "你是这个项目的只读助手。\n<question>\n入口在哪\n</question>" }],
                },
                session_id: "8f23894c-fc08-443c-a7d5-afe8cdfb9105",
              },
              {
                type: "tool_call",
                tool_call: { readToolCall: { args: { path: "/work/src/app/page.tsx" } } },
                timestamp_ms: 1,
                model_call_id: "call_1",
              },
              {
                type: "assistant",
                message: { role: "assistant", content: [{ type: "text", text: "入口在侧边栏。" }] },
                session_id: "8f23894c-fc08-443c-a7d5-afe8cdfb9105",
                timestamp_ms: 2,
              },
              {
                type: "result",
                subtype: "success",
                result: "入口在侧边栏。\n判断：已经有了",
                session_id: "8f23894c-fc08-443c-a7d5-afe8cdfb9105",
              },
            ];
            for (const line of lines) child.stdout.emit("data", `${JSON.stringify(line)}\n`);
            child.emit("close", 0);
          });
          return child;
        },
      }
    );
    expect(events.some((event) => event.kind === "delta" && String(event.text || "").includes("只读助手"))).toBe(
      false
    );
    expect(events.some((event) => event.kind === "delta")).toBe(false);
    const done = events.find((event) => event.kind === "done");
    expect(done?.text).toContain("入口在侧边栏。");
    fs.rmSync(root, { recursive: true, force: true });
  });
});
