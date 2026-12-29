import Link from "next/link";
import { IconStamp } from "@/components/Icons";
import { SectionTitle } from "@/components/SectionTitle";
import type { ReleasedPractice } from "@/lib/released-practices";

const PREVIEW = 8;

export function ReleasedPracticesList({
  projectId,
  practices,
}: {
  projectId: number;
  practices: ReleasedPractice[];
}) {
  const preview = practices.slice(0, PREVIEW);
  const rest = practices.slice(PREVIEW);
  return (
    <section className="bb-card bb-section-card" id="released">
      <div className="bb-section-head">
        <SectionTitle icon={<IconStamp size={16} />}>已发布</SectionTitle>
      </div>
      {practices.length === 0 ? (
        <p className="bb-muted">还没有已发布。发布成功的单会自动汇总到这里。</p>
      ) : (
        <>
          <ul className="bb-confirmed-practices">
            {preview.map((practice) => (
              <li key={practice.bug_id}>
                <Link href={`/bugs/${practice.bug_id}`} prefetch={false}>
                  {practice.line}
                </Link>
              </li>
            ))}
          </ul>
          {rest.length > 0 ? (
            <details className="bb-practices-more">
              <summary>再看 {rest.length} 条</summary>
              <ul className="bb-confirmed-practices">
                {rest.map((practice) => (
                  <li key={practice.bug_id}>
                    <Link href={`/bugs/${practice.bug_id}`} prefetch={false}>
                      {practice.line}
                    </Link>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          {practices.length >= 100 ? (
            <p className="bb-muted">
              更早的已发布在{" "}
              <Link
                className="bb-ask-link"
                href={`/projects/${projectId}/changes`}
                prefetch={false}
              >
                变更
              </Link>{" "}
              页的发布记录里。
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
