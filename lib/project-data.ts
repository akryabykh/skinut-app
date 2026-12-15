import type { Expense, Person } from "@/lib/split-calculator";
import type { MemberInfo } from "@/app/app/projects/members-state";
export type ProjectPayload = { projectName?: string; expenseSort?: string; people: Person[]; expenses: Expense[] };
export type ProjectSnapshot = {
  id: string; name: string; payload: ProjectPayload;
  primary_currency: string; secondary_currency: string | null; manual_rate: number | null;
  updated_at: string; live_token: string; expires_at: string | null; is_claimed: boolean;
  starts_on: string | null; ends_on: string | null;
  status: "active" | "settling" | "archived"; share_token: string | null;
  can_edit: boolean; role: "owner" | "editor" | "viewer" | null; members: MemberInfo[];
  profile: { id: string | null; display_name: string | null; avatar_url: string | null; email: string | null };
};
export type ProjectIndexItem = {
  id: string; name: string; updated_at: string; primary_currency: string; secondary_currency: string | null;
  live_token: string; starts_on: string | null; ends_on: string | null;
  status: ProjectSnapshot["status"]; role: "owner" | "editor" | "viewer"; member_count: number;
  pinned: boolean; last_actor: string; expense_count: number;
};
export const PROJECT_STATUS_LABELS = { active: "Продолжаем вести расходы", settling: "Осталось рассчитаться", archived: "Завершён вручную" } as const;
export function selectFeaturedProject(items: ProjectIndexItem[]) {
  return items.find(item => item.pinned) ?? items.find(item => item.status !== "archived") ?? null;
}
