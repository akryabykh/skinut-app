import { getCurrency } from "@/lib/currencies";

export type Person = {
  id: string;
  name: string;
};

export type Expense = {
  id: string;
  name: string;
  amount: number;
  payerId: string;
  participantIds: string[];
  createdAt?: string;
  /**
   * ISO 4217 currency code the expense was paid in. Optional for backwards
   * compatibility with pre-Block-4 records — when missing, the expense is
   * treated as denominated in the project's primary currency.
   */
  currency?: string;
  /**
   * Multiplier captured at the moment the expense was saved.
   * To convert the expense's amount into the project's primary currency:
   *
   *     primary_amount = expense.amount * expense.exchange_rate_used
   *
   * When undefined (legacy record or expense already in primary currency),
   * a multiplier of 1 is assumed and `amount` is treated as primary directly.
   */
  exchange_rate_used?: number;
  /**
   * Category id from lib/categories.ts (Block 6). Optional for backwards
   * compatibility — missing/unknown ids fall back to "other" in the UI
   * via getCategory().
   */
  category?: string;
  /**
   * Optional weighted split: maps participant id → number of shares.
   * When present, the expense is divided proportionally to shares
   * (sum of weights → 100%). When absent or empty, the split is equal
   * across `participantIds` — the historical behaviour.
   *
   * Persisted inside the project's `payload jsonb`. Additive change:
   * older clients (including iOS) that don't know about `shares` will
   * still read/render the expense, just falling back to equal split.
   */
  shares?: Record<string, number>;
};

export type Transfer = {
  from: string;
  to: string;
  amount: number;
};

export type PersonalCost = {
  personId: string;
  amount: number;
};

function scale(currency: string) { return 10 ** (getCurrency(currency)?.display_decimals ?? 2); }

export function toPrimary(expense: Expense, currency?: string): number {
  const rate = Number.isFinite(expense.exchange_rate_used) && (expense.exchange_rate_used ?? 0) > 0 ? expense.exchange_rate_used! : 1;
  const value = Number(expense.amount) * rate;
  return currency ? Math.round((value + Number.EPSILON) * scale(currency)) / scale(currency) : value;
}
export function getTotalAmount(expenses: Expense[], currency = "RUB"): number {
  const unit = scale(currency);
  return expenses.reduce((sum, expense) => sum + Math.round(toPrimary(expense, currency) * unit), 0) / unit;
}

/** Largest remainder allocation in integer minor units. Stable tie order
 * ensures the same remainder goes to the same person in every view. */
function shares(expense: Expense, people: Set<string>, currency: string): Map<string, number> {
  const ids = [...new Set(expense.participantIds ?? [])].filter(id => people.has(id));
  const result = new Map<string, number>();
  if (!ids.length) return result;
  let weights = ids.map(id => {
    const value = expense.shares?.[id];
    return Number.isFinite(value) && (value ?? 0) > 0 ? value! : 0;
  });
  if (!weights.some(w => w > 0)) weights = ids.map(() => 1);
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const amount = Math.round(toPrimary(expense, currency) * scale(currency));
  const parts = ids.map((id, i) => {
    const exact = amount * weights[i] / totalWeight;
    return { id, units: Math.floor(exact), remainder: exact - Math.floor(exact), index: i };
  });
  let remaining = amount - parts.reduce((sum, part) => sum + part.units, 0);
  const ranked = [...parts].sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const part of ranked) { if (remaining-- > 0) part.units++; }
  for (const part of parts) result.set(part.id, part.units);
  return result;
}

export function calculatePersonalCosts(people: Person[], expenses: Expense[], currency = "RUB"): PersonalCost[] {
  const costs = new Map(people.map(person => [person.id, 0]));
  const ids = new Set(costs.keys());
  for (const expense of expenses) {
    if (!ids.has(expense.payerId)) continue;
    for (const [id, units] of shares(expense, ids, currency)) costs.set(id, costs.get(id)! + units);
  }
  return people.map(person => ({ personId: person.id, amount: (costs.get(person.id) ?? 0) / scale(currency) }));
}
export function calculateBalances(people: Person[], expenses: Expense[], currency = "RUB"): PersonalCost[] {
  const unit = scale(currency);
  const balances = new Map(calculatePersonalCosts(people, expenses, currency).map(cost => [cost.personId, -Math.round(cost.amount * unit)]));
  const ids = new Set(balances.keys());
  for (const expense of expenses) {
    if (!ids.has(expense.payerId) || !shares(expense, ids, currency).size) continue;
    balances.set(expense.payerId, balances.get(expense.payerId)! + Math.round(toPrimary(expense, currency) * unit));
  }
  return people.map(person => ({ personId: person.id, amount: (balances.get(person.id) ?? 0) / unit }));
}
export function calculateTransfers(people: Person[], expenses: Expense[], currency = "RUB"): Transfer[] {
  const unit = scale(currency);
  const balances = calculateBalances(people, expenses, currency);
  const debtors = balances.filter(b => b.amount < 0).map(b => ({ id: b.personId, units: -Math.round(b.amount * unit) }));
  const creditors = balances.filter(b => b.amount > 0).map(b => ({ id: b.personId, units: Math.round(b.amount * unit) }));
  const transfers: Transfer[] = [];
  // Clear exact matches first; remaining matching is greedy, not a promise
  // of a globally minimum transfer count (which requires combinatorial search).
  for (const debtor of debtors) {
    const match = creditors.find(c => c.units > 0 && c.units === debtor.units);
    if (match) { transfers.push({ from: debtor.id, to: match.id, amount: debtor.units / unit }); match.units = 0; debtor.units = 0; }
  }
  for (const debtor of debtors) for (const creditor of creditors) {
    const amount = Math.min(debtor.units, creditor.units);
    if (amount <= 0) continue;
    transfers.push({ from: debtor.id, to: creditor.id, amount: amount / unit });
    debtor.units -= amount; creditor.units -= amount;
  }
  return transfers;
}
