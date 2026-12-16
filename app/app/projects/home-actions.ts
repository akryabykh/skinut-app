"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getProjectSnapshot } from "./live-actions";
import { selectFeaturedProject, type ProjectIndexItem, type ProjectSnapshot } from "@/lib/project-data";
export type ProjectsHomeData = { items: ProjectIndexItem[]; featured: ProjectSnapshot | null };
export async function getProjectsHome(): Promise<ProjectsHomeData> {
  const started = performance.now();
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("get_project_index", {});
  if (error) {
    console.error("[projects-home] index RPC failed", { code: error.code });
    if (error.code === "PGRST202") throw new Error("PROJECT_SCHEMA_NOT_READY");
    throw new Error("Не удалось загрузить список проектов. Повторите попытку.");
  }
  const items = data as unknown as ProjectIndexItem[];
  const featured = selectFeaturedProject(items);
  const snapshot = featured ? await getProjectSnapshot({ id: featured.id }) : null;
  if (process.env.NODE_ENV !== "production") console.info(`[projects-home] ${(performance.now() - started).toFixed(0)}ms; ${featured ? 2 : 1} data RPCs`);
  return { items, featured: snapshot };
}
export async function pinProject(id: string, pinned: boolean) {
  const projectId = z.string().uuid().parse(id);
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("set_project_pin", { p_project_id: projectId, p_pinned: z.boolean().parse(pinned) });
  if (error) throw new Error("Не удалось закрепить проект");
  revalidatePath("/app/projects");
}
export async function updateProjectWorkflow(formData: FormData): Promise<{ ok: boolean; message: string }> {
  const schema = z.object({ id: z.string().uuid(), version: z.string().min(1), status: z.enum(["active", "settling", "archived"]),
    starts: z.string().regex(/^$|^\d{4}-\d{2}-\d{2}$/), ends: z.string().regex(/^$|^\d{4}-\d{2}-\d{2}$/) });
  const result = schema.safeParse({ id: formData.get("id"), version: formData.get("version"), status: formData.get("status"), starts: formData.get("starts"), ends: formData.get("ends") });
  if (!result.success) return { ok: false, message: "Проверьте статус и даты проекта" };
  const value = result.data;
  if (value.starts && value.ends && value.ends < value.starts) return { ok: false, message: "Дата окончания должна быть не раньше начала" };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.from("app_projects").update({ status: value.status, starts_on: value.starts || null, ends_on: value.ends || null }).eq("id", value.id).eq("updated_at", value.version).select("id").maybeSingle();
  if (error || !data) return { ok: false, message: "Проект изменился или у вас нет прав. Обновите страницу и повторите попытку." };
  revalidatePath("/app/projects"); revalidatePath(`/app/projects/${value.id}`);
  return { ok: true, message: "Состояние проекта сохранено" };
}
