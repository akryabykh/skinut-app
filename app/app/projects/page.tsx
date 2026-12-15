import { redirect } from "next/navigation";
import { createSupabaseServerClient, getCurrentUser } from "@/lib/supabase/server";
import { ProjectsHome } from "@/components/projects/projects-home";
import { getProjectsHome } from "./home-actions";
export default async function ProjectsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/auth/sign-in");
  const supabase = await createSupabaseServerClient();
  const [home, profileResult] = await Promise.all([
    getProjectsHome(), supabase.from("profiles").select("display_name,email,avatar_url").eq("id", user.id).maybeSingle(),
  ]);
  const profile = profileResult.data;
  return <ProjectsHome initial={home} userId={user.id} displayName={profile?.display_name ?? user.email?.split("@")[0] ?? "Участник"} email={user.email ?? ""} avatarUrl={profile?.avatar_url ?? null} />;
}
