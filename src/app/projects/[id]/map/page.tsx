import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function ProjectMapPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  redirect(`/projects/${id}/handbook`);
}
