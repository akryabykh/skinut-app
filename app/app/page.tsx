import { redirect } from "next/navigation";
import { ExpenseCalculator } from "@/components/expense-calculator";
import { ProjectWorkspace } from "@/components/project-workspace";
import { getCurrentUser } from "@/lib/supabase/server";
type SearchParams = Record<string, string | string[] | undefined>;
export default async function AppPage({ searchParams }: { searchParams?: Promise<SearchParams> }) {
  const params = searchParams ? await searchParams : {};
  const id = Array.isArray(params.project) ? params.project[0] : params.project;
  if (!id) return <ExpenseCalculator />;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) redirect("/app/projects");
  const user = await getCurrentUser();
  if (!user) redirect(`/auth/sign-in?next=${encodeURIComponent(`/app?project=${id}`)}`);
  return <ProjectWorkspace key={`${user.id}:${id}`} projectId={id} userId={user.id} />;
}
