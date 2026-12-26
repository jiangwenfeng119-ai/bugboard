"use client";

import { Fragment, useState } from "react";
import { IconFolder, IconPencil } from "@/components/Icons";
import { SectionTitle } from "@/components/SectionTitle";
import type { ProjectDocument } from "@/lib/project-documents";
import { projectLogoSrc } from "@/lib/project-logo-shared";
import { profileField, profileHref, type ProjectProfile } from "@/lib/project-profile";
import { formatDateTime } from "@/lib/time";
import { ProjectProfileDialog } from "../ProjectProfileDialog";

const OVERVIEW_FIELDS = [
  "product_manager",
  "experience_officer",
  "tech_stack",
  "github_url",
  "default_branch",
  "agent_notes",
] as const;

export function ProductOverview({
  projectId,
  name,
  code,
  description,
  hasLogo,
  updatedAt,
  profile,
  documents,
  canEdit,
}: {
  projectId: number;
  name: string;
  code: string;
  description: string;
  hasLogo: boolean;
  updatedAt: string;
  profile: ProjectProfile;
  documents: ProjectDocument[];
  canEdit: boolean;
}) {
  const [open, setOpen] = useState(false);

  return (
    <section className="bb-card bb-section-card">
      <div className="bb-section-head">
        <SectionTitle icon={<IconFolder size={16} />}>项目概况</SectionTitle>
        {canEdit ? (
          <button type="button" className="bb-btn bb-btn-ghost" onClick={() => setOpen(true)}>
            <IconPencil size={15} />
            编辑资料
          </button>
        ) : null}
      </div>
      <dl className="bb-profile-grid">
        <dt>项目名称</dt>
        <dd>
          {name} {code ? <code className="bb-slug">{code}</code> : null}
        </dd>
        <dt>说明</dt>
        <dd>{description || <span className="bb-muted">未填写</span>}</dd>
        <dt>Logo</dt>
        <dd>
          {hasLogo ? (
            // 登录后的项目图，浏览器直接带上 cookie。
            // eslint-disable-next-line @next/next/no-img-element
            <img className="bb-logo-preview" src={projectLogoSrc(projectId, updatedAt)} alt="" />
          ) : (
            <span className="bb-muted">未上传</span>
          )}
        </dd>
        {OVERVIEW_FIELDS.map((key) => {
          const field = profileField(key);
          const value = profile[key];
          return (
            <Fragment key={key}>
              <dt>{field.label}</dt>
              <dd>
                {value ? (
                  field.kind === "url" && profileHref(value) ? (
                    <a href={profileHref(value) || undefined} target="_blank" rel="noreferrer">
                      {value}
                    </a>
                  ) : (
                    value
                  )
                ) : (
                  <span className="bb-muted">未填写</span>
                )}
              </dd>
            </Fragment>
          );
        })}
        <dt>更新时间</dt>
        <dd>{updatedAt ? formatDateTime(updatedAt) : <span className="bb-muted">未填写</span>}</dd>
      </dl>
      <ProjectProfileDialog
        open={open}
        projectId={projectId}
        isAdmin={canEdit}
        draft={{ name, code, description, profile }}
        hasLogo={hasLogo}
        updatedAt={updatedAt}
        documents={documents}
        onClose={() => setOpen(false)}
        onSaved={() => {
          setOpen(false);
          window.location.reload();
        }}
      />
    </section>
  );
}
