import { TestHandbookBoard } from "./TestHandbookBoard";
import { isProjectAdmin } from "@/lib/permissions";
import { requireUser } from "@/lib/session-guard";
import { getProject } from "@/lib/services";
import { listTestHandbook } from "@/lib/test-handbook";

export const dynamic = "force-dynamic";

export default async function TestsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const identity = await requireUser();
  const { id } = await params;
  const projectId = Number(id);
  getProject(identity, projectId);
  const data = listTestHandbook(identity, projectId);
  return (
    <TestHandbookBoard
      projectId={projectId}
      canEdit={isProjectAdmin(identity, projectId)}
      initial={data}
    />
  );
}
