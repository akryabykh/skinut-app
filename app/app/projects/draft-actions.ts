"use server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { projectPayloadSchema } from "@/lib/project-validation";
import { isCurrencyCode } from "@/lib/currencies";
const schema = z.object({ payload: projectPayloadSchema, primary: z.string().refine(isCurrencyCode), secondary: z.string().refine(isCurrencyCode).nullable(), rate: z.number().finite().positive().nullable() });
export async function createProjectCopy(input: z.input<typeof schema>): Promise<{ href: string }> {
  const value = schema.parse(input);
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("create_project_copy", { p_name: value.payload.projectName ?? "Расчёт", p_payload: value.payload as never, p_primary: value.primary, p_secondary: value.secondary, p_rate: value.rate });
  if (error || !data) throw new Error("Не удалось сохранить копию. Скачайте свои правки и повторите попытку.");
  const copy = data as { id: string; token: string | null };
  return { href: copy.token ? `/p/${copy.token}` : `/app?project=${copy.id}` };
}
