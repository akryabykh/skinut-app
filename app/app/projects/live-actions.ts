"use server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { ProjectSnapshot } from "@/lib/project-data";
import { z } from "zod";
const requestSchema = z.object({ id: z.string().uuid().optional(), token: z.string().uuid().optional() })
  .refine(value => Boolean(value.id) !== Boolean(value.token), "Укажите проект или ссылку");
/** The server reauthorizes every event/focus/reconnect read. A broadcast is
 * only a hint and never a source of financial data or permissions. */
export async function getProjectSnapshot(request: { id?: string; token?: string }): Promise<ProjectSnapshot | null> {
  const input = requestSchema.parse(request);
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("get_project_snapshot", { p_project_id: input.id ?? null, p_token: input.token ?? null });
  if (error) throw new Error("Не удалось загрузить расчёт. Проверьте соединение и повторите попытку.");
  return data as unknown as ProjectSnapshot | null;
}
