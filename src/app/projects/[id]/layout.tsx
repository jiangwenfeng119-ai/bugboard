import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { roleDisplayName } from "@/lib/account-roles";
import { canEnterAdmin, hasPermission } from "@/lib/permissions";
import { requireUser } from "@/lib/session-guard";
import { listProjectDocuments } from "@/lib/project-documents";
import { projectHasLogo } from "@/lib/project-logo";
import { profileFromRow } from "@/lib/project-profile";
import { getProject, listProjects } from "@/lib/services";
import { ProjectHeader } from "./ProjectHeader";
import { ProjectTabs } from "./ProjectTabs";
import { ProjectSwitcher } from "./ProjectSwitcher";

export const dynamic = "force-dynamic";

export default async function ProjectLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ id: string }>;
}) {
  const identity = await requireUser();
  const { id } = await params;
  const projectId = Number(id);
  const project = getProject(identity, projectId);
  const projects = listProjects(identity);

  return (
    <AppShell
      username={identity.username}
      role={identity.role}
      roleName={roleDisplayName(identity.role)}
      canEnterAdmin={canEnterAdmin(identity)}
      projectSwitcher={
        <ProjectSwitcher
          currentId={project.id}
          projects={projects.map((p) => ({ id: p.id, name: p.name }))}
        />
      }
    >
      <ProjectHeader
        projectId={project.id}
        name={project.name}
        code={project.code}
        description={project.description}
        hasLogo={projectHasLogo(project)}
        updatedAt={project.updated_at}
        profile={profileFromRow(project)}
        documents={listProjectDocuments(identity, project.id)}
        isAdmin={hasPermission(identity, "handbook.edit")}
        canDelete={hasPermission(identity, "projects.delete")}
      />
      <ProjectTabs
        projectId={project.id}
        isAdmin={hasPermission(identity, "members.manage")}
      />
      {children}
      <Link href="/projects" className="bb-crumb bb-crumb-end">
        ← 全部项目
      </Link>
    </AppShell>
  );
}
