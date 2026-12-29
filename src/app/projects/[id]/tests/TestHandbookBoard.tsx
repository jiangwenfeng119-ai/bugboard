"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { IconFlow, IconPlus } from "@/components/Icons";
import { ImageLightbox } from "@/components/ImageLightbox";
import { SectionTitle } from "@/components/SectionTitle";
import { TestHandbookEmptyNote } from "./TestHandbookEmptyNote";
import {
  buildTestBugPrefill,
  TEST_BUG_PREFILL_KEY,
  type TestSurface,
} from "@/lib/test-handbook-prefill";
import type { TestHandbookPayload, TestStepView } from "@/lib/test-handbook";

const STATUSES = [
  { id: "untested", label: "未测" },
  { id: "pass", label: "通过" },
  { id: "fail", label: "不通过" },
] as const;

export function TestHandbookBoard({
  projectId,
  canEdit,
  initial,
}: {
  projectId: number;
  canEdit: boolean;
  initial: TestHandbookPayload;
}) {
  const router = useRouter();
  const [data, setData] = useState(initial);
  const [error, setError] = useState("");
  const [flowTitle, setFlowTitle] = useState("");

  async function reload() {
    const res = await fetch(`/api/projects/${projectId}/tests`);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError((body as { error?: string }).error || "加载失败");
      return;
    }
    setData(body as TestHandbookPayload);
    setError("");
  }

  async function send(url: string, init: RequestInit) {
    const res = await fetch(url, init);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError((body as { error?: string }).error || "保存失败");
      if ((body as { error?: string }).error === "这一步已经没有了") await reload();
      return false;
    }
    setError("");
    await reload();
    return true;
  }

  async function saveResult(step: TestStepView, status: string, actual: string) {
    const res = await fetch(`/api/projects/${projectId}/test-steps/${step.id}/result`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status, actual }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError((body as { error?: string }).error || "保存失败");
      if ((body as { error?: string }).error === "这一步已经没有了") await reload();
      return false;
    }
    setError("");
    await reload();
    return true;
  }

  function openBug(flowTitleText: string, step: TestStepView) {
    const prefill = buildTestBugPrefill({
      surface: step.surface,
      accountLabel: step.accountLabel,
      flowTitle: flowTitleText,
      stepPosition: step.position,
      stepTitle: step.title,
      action: step.action,
      expected: step.expected,
      actual: step.result?.actual ?? "",
    });
    sessionStorage.setItem(
      TEST_BUG_PREFILL_KEY,
      JSON.stringify({ ...prefill, stepId: step.id, imageUrl: step.imageUrl || undefined })
    );
    router.push(`/projects/${projectId}/bugs`);
  }

  return (
    <div className="bb-handbook">
      {error ? <p className="bb-error">{error}</p> : null}
      {data.flows.length === 0 ? <TestHandbookEmptyNote /> : null}
      {canEdit ? (
        <form
          className="bb-card bb-section-card"
          onSubmit={(event) => {
            event.preventDefault();
            void send(`/api/projects/${projectId}/test-flows`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ title: flowTitle }),
            }).then((ok) => {
              if (ok) setFlowTitle("");
            });
          }}
        >
          <SectionTitle icon={<IconPlus size={16} />}>添加流程</SectionTitle>
          <div className="bb-field">
            <label className="bb-label" htmlFor="test-flow-title">
              流程标题
            </label>
            <input
              id="test-flow-title"
              className="bb-input"
              value={flowTitle}
              onChange={(event) => setFlowTitle(event.target.value)}
              maxLength={80}
              required
            />
          </div>
          <button className="bb-btn" type="submit">
            添加
          </button>
        </form>
      ) : null}
      {data.flows.map((flow) => (
        <section key={flow.id} className="bb-card bb-section-card">
          <SectionTitle icon={<IconFlow size={16} />}>{flow.title}</SectionTitle>
          {canEdit ? (
            <FlowEditor
              projectId={projectId}
              flowId={flow.id}
              title={flow.title}
              onSend={send}
            />
          ) : null}
          {flow.steps.map((step) => (
            <article key={step.id} className="bb-handbook-decision">
              <h3>
                {step.position}. {step.title}
              </h3>
              <p className="bb-muted">
                {step.surface === "app" ? "在 App 做" : "在 PC 做"}
                {step.accountLabel ? ` · 账号 ${step.accountLabel}` : ""}
              </p>
              {step.action ? <p>{step.action}</p> : null}
              <p>期望结果：{step.expected || "—"}</p>
              {step.imageUrl ? (
                <ImageLightbox
                  src={step.imageUrl}
                  alt={step.title}
                  className="bb-test-shot"
                />
              ) : (
                <p className="bb-muted">还没有截图</p>
              )}
              {step.changedAfterCheck ? <p>这一步在你勾选之后改过</p> : null}
              <ResultControls
                step={step}
                onSave={(status, actual) => saveResult(step, status, actual)}
                onOpenBug={() => openBug(flow.title, step)}
              />
              {canEdit ? (
                <StepEditor projectId={projectId} flow={flow} step={step} onSend={send} />
              ) : null}
            </article>
          ))}
          {canEdit ? <StepCreator projectId={projectId} flowId={flow.id} onSend={send} /> : null}
        </section>
      ))}
    </div>
  );
}

function ResultControls({
  step,
  onSave,
  onOpenBug,
}: {
  step: TestStepView;
  onSave: (status: string, actual: string) => Promise<boolean>;
  onOpenBug: () => void;
}) {
  const [actual, setActual] = useState(step.result?.actual ?? "");
  const status = step.result?.status ?? "untested";
  return (
    <div>
      <div role="radiogroup" aria-label="测试结果">
        {STATUSES.map((item) => (
          <label key={item.id}>
            <input
              type="radio"
              name={`result-${step.id}`}
              checked={status === item.id}
              onChange={() => {
                void onSave(item.id, actual).then((ok) => {
                  if (!ok) setActual(step.result?.actual ?? "");
                });
              }}
            />
            {item.label}
          </label>
        ))}
      </div>
      <div className="bb-field">
        <label className="bb-label" htmlFor={`actual-${step.id}`}>
          实际结果
        </label>
        <textarea
          id={`actual-${step.id}`}
          className="bb-textarea"
          value={actual}
          maxLength={8000}
          onChange={(event) => setActual(event.target.value)}
          onBlur={() => {
            if (actual === (step.result?.actual ?? "")) return;
            void onSave(status, actual).then((ok) => {
              if (!ok) setActual(step.result?.actual ?? "");
            });
          }}
        />
      </div>
      {status === "fail" && !step.result?.bugId ? (
        <button type="button" className="bb-btn" onClick={onOpenBug}>
          开成报障
        </button>
      ) : null}
      {step.result?.publicId ? (
        <a href={`/bugs/${step.result.bugId}`}>{step.result.publicId}</a>
      ) : null}
    </div>
  );
}

function FlowEditor({
  projectId,
  flowId,
  title,
  onSend,
}: {
  projectId: number;
  flowId: number;
  title: string;
  onSend: (url: string, init: RequestInit) => Promise<boolean>;
}) {
  const [value, setValue] = useState(title);
  return (
    <div className="bb-field">
      <input className="bb-input" value={value} onChange={(event) => setValue(event.target.value)} maxLength={80} />
      <button
        type="button"
        className="bb-btn bb-btn-secondary"
        onClick={() =>
          void onSend(`/api/projects/${projectId}/test-flows/${flowId}`, {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ title: value }),
          })
        }
      >
        保存流程标题
      </button>
      <button
        type="button"
        className="bb-btn bb-btn-ghost"
        onClick={() => void onSend(`/api/projects/${projectId}/test-flows/${flowId}`, { method: "DELETE" })}
      >
        删除流程
      </button>
    </div>
  );
}

function StepCreator({
  projectId,
  flowId,
  onSend,
}: {
  projectId: number;
  flowId: number;
  onSend: (url: string, init: RequestInit) => Promise<boolean>;
}) {
  const [title, setTitle] = useState("");
  const [surface, setSurface] = useState<TestSurface>("app");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void onSend(`/api/projects/${projectId}/test-flows/${flowId}/steps`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ title, surface }),
        }).then((ok) => {
          if (ok) setTitle("");
        });
      }}
    >
      <SectionTitle as="h3" icon={<IconPlus size={16} />}>添加步骤</SectionTitle>
      <div className="bb-field">
        <input className="bb-input" value={title} onChange={(event) => setTitle(event.target.value)} required maxLength={200} placeholder="步骤标题" />
      </div>
      <div className="bb-field">
        <select className="bb-input" value={surface} onChange={(event) => setSurface(event.target.value as TestSurface)}>
          <option value="app">在 App 做</option>
          <option value="pc">在 PC 做</option>
        </select>
      </div>
      <button className="bb-btn" type="submit">
        添加步骤
      </button>
    </form>
  );
}

function StepEditor({
  projectId,
  flow,
  step,
  onSend,
}: {
  projectId: number;
  flow: TestHandbookPayload["flows"][number];
  step: TestStepView;
  onSend: (url: string, init: RequestInit) => Promise<boolean>;
}) {
  const [title, setTitle] = useState(step.title);
  const [surface, setSurface] = useState(step.surface);
  const [accountLabel, setAccountLabel] = useState(step.accountLabel);
  const [action, setAction] = useState(step.action);
  const [expected, setExpected] = useState(step.expected);

  function move(dir: -1 | 1) {
    const ids = flow.steps.map((item) => item.id);
    const index = ids.indexOf(step.id);
    const next = index + dir;
    if (next < 0 || next >= ids.length) return;
    const swapped = [...ids];
    const [item] = swapped.splice(index, 1);
    swapped.splice(next, 0, item);
    void onSend(`/api/projects/${projectId}/test-flows/${flow.id}/steps/reorder`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ids: swapped }),
    });
  }

  return (
    <div>
      <button type="button" className="bb-btn bb-btn-ghost" onClick={() => move(-1)}>
        上移
      </button>
      <button type="button" className="bb-btn bb-btn-ghost" onClick={() => move(1)}>
        下移
      </button>
      <div className="bb-field">
        <input className="bb-input" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={200} />
      </div>
      <div className="bb-field">
        <select className="bb-input" value={surface} onChange={(event) => setSurface(event.target.value as TestSurface)}>
          <option value="app">在 App 做</option>
          <option value="pc">在 PC 做</option>
        </select>
      </div>
      <div className="bb-field">
        <input className="bb-input" value={accountLabel} onChange={(event) => setAccountLabel(event.target.value)} maxLength={80} placeholder="账号名" />
      </div>
      <div className="bb-field">
        <textarea className="bb-textarea" value={action} onChange={(event) => setAction(event.target.value)} maxLength={8000} placeholder="怎么操作" />
      </div>
      <div className="bb-field">
        <textarea className="bb-textarea" value={expected} onChange={(event) => setExpected(event.target.value)} maxLength={8000} placeholder="期望结果" />
      </div>
      <button
        type="button"
        className="bb-btn bb-btn-secondary"
        onClick={() =>
          void onSend(`/api/projects/${projectId}/test-steps/${step.id}`, {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ title, surface, accountLabel, action, expected }),
          })
        }
      >
        保存步骤
      </button>
      <label className="bb-btn bb-btn-secondary">
        更换截图
        <input
          type="file"
          accept=".png,.jpg,.jpeg,.webp,.gif,image/png,image/jpeg,image/webp,image/gif"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            const form = new FormData();
            form.set("file", file);
            void onSend(`/api/projects/${projectId}/test-steps/${step.id}/image`, {
              method: "POST",
              body: form,
            });
          }}
        />
      </label>
      {step.imageUrl ? (
        <button
          type="button"
          className="bb-btn bb-btn-ghost"
          onClick={() =>
            void onSend(`/api/projects/${projectId}/test-steps/${step.id}/image`, { method: "DELETE" })
          }
        >
          去掉截图
        </button>
      ) : null}
      <button
        type="button"
        className="bb-btn bb-btn-ghost"
        onClick={() => void onSend(`/api/projects/${projectId}/test-steps/${step.id}`, { method: "DELETE" })}
      >
        删除步骤
      </button>
    </div>
  );
}
