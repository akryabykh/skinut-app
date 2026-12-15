import { AnonExpiredPage } from "@/components/anon-expired-page";
import { ProjectWorkspace } from "@/components/project-workspace";
import { getCurrentUser } from "@/lib/supabase/server";
export default async function AnonProjectPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token)) return <AnonExpiredPage />;
  const user = await getCurrentUser();
  return <ProjectWorkspace key={`${user?.id ?? "anonymous"}:${token}`} anonToken={token} userId={user?.id ?? "anonymous"} />;
}
