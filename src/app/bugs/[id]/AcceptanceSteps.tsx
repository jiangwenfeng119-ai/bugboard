"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { AcceptanceStep } from "@/lib/test-handbook";

const SHOWN = 8;

export function AcceptanceSteps({
  projectId,
  steps,
}: {
  projectId: number;
  steps: AcceptanceStep[];
}) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<number | null>(null);
  const shown = steps.slice(0, SHOWN);
  const rest = steps.length - shown.length;

  async function mark(stepId: number, status: "pass" | "fail") {
    setBusy(stepId);
    setError("");
    try {
      const res = await fetch(`/api/projects/${projectId}/test-steps/${stepId}/result`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error || "没有记下这一步");
        return;
      }
      router.refresh();
    } catch {
      setError("网络异常，请重试");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="bb-accept-steps">
      <p className="bb-label">验收时勾这些步骤</p>
      <ul>
        {shown.map((step) => (
          <li key={step.id}>
            <span>{step.title}</span>
            <span className="bb-accept-step-state">
              {step.status === "pass" ? "通过" : step.status === "fail" ? "不通过" : "还没勾"}
            </span>
            <button
              type="button"
              className="bb-btn bb-btn-ghost"
              disabled={busy === step.id}
              onClick={() => mark(step.id, "pass")}
            >
              通过
            </button>
            <button
              type="button"
              className="bb-btn bb-btn-ghost"
              disabled={busy === step.id}
              onClick={() => mark(step.id, "fail")}
            >
              不通过
            </button>
          </li>
        ))}
      </ul>
      {rest > 0 ? (
        <p className="bb-muted">
          其余 {rest} 步在 <Link href={`/projects/${projectId}/tests`}>测试</Link>
        </p>
      ) : null}
      {error ? <p className="bb-form-error">{error}</p> : null}
    </div>
  );
}
