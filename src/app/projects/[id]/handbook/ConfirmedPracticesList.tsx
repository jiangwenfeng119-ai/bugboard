import Link from "next/link";
import { IconCircleCheck } from "@/components/Icons";
import { SectionTitle } from "@/components/SectionTitle";
import type { ConfirmedPractice } from "@/lib/confirmed-practices";

export function ConfirmedPracticesList({
  projectId,
  practices,
}: {
  projectId: number;
  practices: ConfirmedPractice[];
}) {
  return (
    <section className="bb-card bb-section-card">
      <div className="bb-section-head">
        <SectionTitle icon={<IconCircleCheck size={16} />}>已确认的做法</SectionTitle>
      </div>
      {practices.length === 0 ? (
        <p className="bb-muted">还没有已确认的做法。确认已修复的报障会自动汇总到这里。</p>
      ) : (
        <>
          <ul className="bb-confirmed-practices">
            {practices.map((practice) => (
              <li key={practice.bug_id}>
                <Link href={`/bugs/${practice.bug_id}`} prefetch={false}>
                  {practice.line}
                </Link>
              </li>
            ))}
          </ul>
          {practices.length >= 100 ? (
            <p className="bb-muted">
              更早的已确认做法在{" "}
              <Link
                className="bb-ask-link"
                href={`/projects/${projectId}/bugs?status=confirmed`}
                prefetch={false}
              >
                报障列表
              </Link>{" "}
              里按已确认筛选。
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
