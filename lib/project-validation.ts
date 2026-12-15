import { z } from "zod";
const id = z.string().min(1).max(128);
const person = z.object({ id, name: z.string().trim().min(1).max(120) }).passthrough();
const expense = z.object({
  id, name: z.string().trim().min(1).max(200), amount: z.coerce.number().finite().positive().max(1e12),
  payerId: id, participantIds: z.array(id).min(1).max(500),
  currency: z.string().length(3).optional(), exchange_rate_used: z.number().finite().positive().optional(),
  shares: z.record(z.number().finite().min(0).max(1e6)).optional(),
}).passthrough();
export const projectPayloadSchema = z.object({
  projectName: z.string().trim().max(120).optional(),
  expenseSort: z.string().optional(), people: z.array(person).max(500), expenses: z.array(expense).max(10000),
}).passthrough().superRefine((value, ctx) => {
  const ids = new Set(value.people.map(p => p.id));
  if (ids.size !== value.people.length || new Set(value.expenses.map(e => e.id)).size !== value.expenses.length) ctx.addIssue({ code: "custom", message: "Повторяющиеся идентификаторы" });
  for (const e of value.expenses) if (!ids.has(e.payerId) || e.participantIds.some(id => !ids.has(id)) || new Set(e.participantIds).size !== e.participantIds.length) ctx.addIssue({ code: "custom", message: "Некорректный состав траты" });
});
