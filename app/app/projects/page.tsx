import { redirect } from "next/navigation";
import { createSupabaseServerClient, getCurrentUser } from "@/lib/supabase/server";
import { ProjectsHome } from "@/components/projects/projects-home";
import Link from "next/link";
import { getProjectsHome } from "./home-actions";
export default async function ProjectsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/auth/sign-in");
  const supabase = await createSupabaseServerClient();
  const [homeResult, profileResult] = await Promise.all([
    getProjectsHome().then(data => ({ data, unavailable: false as const })).catch(error => {
      if (error instanceof Error && error.message === "PROJECT_SCHEMA_NOT_READY") return { data: null, unavailable: true as const };
      throw error;
    }),
    supabase.from("profiles").select("display_name,email,avatar_url").eq("id", user.id).maybeSingle(),
  ]);
  if (homeResult.unavailable) return <main className="max-w-xl mx-auto px-6 py-16">
    <h1 className="text-2xl font-bold">Обновление приложения ещё не завершено</h1>
    <p className="mt-4 text-muted">Эта версия пока не может открыть ваши проекты. Попробуйте позже.</p>
    <Link href="/" className="inline-block mt-6 text-accent underline">На главную</Link>
  </main>;
  const home = homeResult.data;
  const profile = profileResult.data;
  return <ProjectsHome initial={home} userId={user.id} displayName={profile?.display_name ?? user.email?.split("@")[0] ?? "Участник"} email={user.email ?? ""} avatarUrl={profile?.avatar_url ?? null} />;
}
