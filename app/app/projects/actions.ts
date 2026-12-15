"use server";

import { projectPayloadSchema } from "@/lib/project-validation";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  DEFAULT_PRIMARY_CURRENCY,
  isCurrencyCode,
  type CurrencyCode,
} from "@/lib/currencies";
import { getExchangeRate } from "@/lib/exchange-rate";
import { SAVE_CONFLICT_MESSAGE, type SaveResult } from "@/lib/project-save-queue";

// Helper: ensures we have a Supabase client and a logged-in user.
// If the user isn't logged in, redirects to sign-in (NEXT_REDIRECT thrown).
async function requireUser() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect("/auth/sign-in");
  }
  return { supabase, user };
}

// Zod schema for the create-project form.
// `secondary` may arrive as the empty string (when the user leaves the
// optional select on its placeholder) — we coerce that to null.
const createProjectSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Название обязательно")
    .max(120, "Слишком длинное"),
  primary: z
    .string()
    .trim()
    .toUpperCase()
    .refine(isCurrencyCode, "Неподдерживаемая основная валюта"),
  secondary: z
    .string()
    .trim()
    .toUpperCase()
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null))
    .refine(
      (v) => v === null || isCurrencyCode(v),
      "Неподдерживаемая дополнительная валюта",
    ),
});

// Creates a project with name + currencies and redirects to the calculator
// pointing at it. Form-based — called from /app/projects/new which renders
// a small form with name + primary/secondary selects.
//
// Internally goes through the SECURITY DEFINER RPC `create_app_project`
// to bypass the RLS SELECT race condition (see Block 3b fix migration).
export async function createProject(formData: FormData) {
  const parsed = createProjectSchema.safeParse({
    name: formData.get("name"),
    primary: formData.get("primary"),
    secondary: formData.get("secondary"),
  });
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Некорректные данные");
  }

  const { name, primary, secondary } = parsed.data;

  if (secondary && secondary === primary) {
    throw new Error("Дополнительная валюта должна отличаться от основной");
  }

  const { supabase } = await requireUser();

  const { data: projectId, error } = await supabase.rpc("create_app_project", {
    p_name: name,
    p_primary_currency: primary,
    p_secondary_currency: secondary,
  });

  if (error || !projectId) {
    throw new Error(error?.message ?? "Не удалось создать проект");
  }

  // Правило: курс фиксируется один раз — при создании проекта.
  // Делаем разовый live-fetch и записываем в manual_rate. Дальше курс
  // никогда не пересчитывается автоматически — только вручную в
  // настройках. Если апстрим недоступен → проект создаётся без курса,
  // подсосётся lazily при первом открытии калькулятора.
  if (secondary && secondary !== primary) {
    try {
      const result = await getExchangeRate(secondary, primary);
      await supabase
        .from("app_projects")
        .update({ manual_rate: result.rate })
        .eq("id", projectId);
    } catch (err) {
      console.warn(
        `[createProject] failed to lock initial rate ${secondary}→${primary} for ${projectId}`,
        err,
      );
    }
  }

  revalidatePath("/account");
  redirect(`/app?project=${projectId}`);
}

// Import a guest-mode calculator state as a new project. Called from
// `<GuestImportBanner />` on /app/projects when the user signs in while
// a local state still lives in localStorage. Creates a default RUB-only
// project, writes the payload through saveProjectPayload (which enriches
// currency fields), and returns the new id so the client can navigate
// to it. Does NOT redirect — caller decides navigation.
export async function importGuestProject(
  payload: unknown,
): Promise<{ id: string }> {
  const { supabase } = await requireUser();

  let name = "Локальный расчёт";
  if (
    typeof payload === "object" &&
    payload !== null &&
    "projectName" in payload
  ) {
    const candidate = (payload as { projectName: unknown }).projectName;
    if (typeof candidate === "string" && candidate.trim().length > 0) {
      name = candidate.trim().slice(0, 120);
    }
  }

  const { data: projectId, error } = await supabase.rpc("create_app_project", {
    p_name: name,
    p_primary_currency: DEFAULT_PRIMARY_CURRENCY,
    p_secondary_currency: null,
  });
  if (error || !projectId) {
    throw new Error(error?.message ?? "Не удалось создать проект");
  }

  // Persist the payload through the normal save path so currency
  // enrichment runs (legacy expenses get exchange_rate_used stamped, etc.).
  const { data: created, error: createdError } = await supabase
    .from("app_projects").select("updated_at").eq("id", projectId).single();
  if (createdError || !created) throw new Error("Не удалось загрузить созданный проект");
  const saved = await saveProjectPayload(projectId as string, payload, created.updated_at);
  if (!saved.ok) throw new Error(saved.message);

  revalidatePath("/app/projects");
  return { id: projectId as string };
}

const renameSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1, "Название обязательно").max(120, "Слишком длинное"),
});

export async function renameProject(formData: FormData) {
  const parsed = renameSchema.safeParse({
    id: formData.get("id"),
    name: formData.get("name"),
  });
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Некорректные данные");
  }

  const { supabase } = await requireUser();

  const { error } = await supabase
    .from("app_projects")
    .update({ name: parsed.data.name })
    .eq("id", parsed.data.id);

  if (error) {
    throw new Error(error.message);
  }

  revalidatePath("/account");
}

const deleteSchema = z.object({
  id: z.string().uuid(),
});

// Schema for editing the primary/secondary currency of an existing project.
// Same currency-validation rules as createProjectSchema; we just guard
// projectId as uuid here.
//
// `manualRate` arrives as a string from the input — the user enters X in
// "1 primary = X secondary" form (human-readable). We convert to a positive
// number, leaving "" / undefined as null (= "no manual override, use live").
// We store the inverse (secondary→primary direction) below in
// updateProjectCurrencies — this schema only parses the user-facing value.
const editCurrenciesSchema = z.object({
  projectId: z.string().uuid(),
  primary: z
    .string()
    .trim()
    .toUpperCase()
    .refine(isCurrencyCode, "Неподдерживаемая основная валюта"),
  secondary: z
    .string()
    .trim()
    .toUpperCase()
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null))
    .refine(
      (v) => v === null || isCurrencyCode(v),
      "Неподдерживаемая дополнительная валюта",
    ),
  // User-facing rate: "1 primary = X secondary". May be empty/missing.
  manualRateDisplay: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => {
      if (v === null || v === undefined || v === "") return null;
      // Accept both "," and "." as decimal separators (RU locale users
      // routinely type "0,40" in number inputs that allow it).
      const normalized = v.replace(",", ".");
      const num = Number(normalized);
      if (!Number.isFinite(num)) return Number.NaN;
      return num;
    })
    .refine(
      (v) => v === null || (Number.isFinite(v) && v > 0),
      "Курс должен быть положительным числом",
    ),
});

// Block 5: Edit project's primary and/or secondary currency after creation.
//
// Guard rails:
//   - Cannot change primary if the project has any saved expenses — the
//     existing exchange_rate_used multipliers were computed against the
//     old primary; changing it would silently distort historical totals.
//     The user must either delete those expenses or stay on the same primary.
//   - Cannot remove secondary (or replace it with another code) if there
//     are expenses denominated in that secondary — same logic: those rows
//     would orphan their currency context.
//   - primary != secondary (or secondary is null) — enforced by DB CHECK
//     and by client-side schema.
//
// RLS does the authorization (only editor/owner can update app_projects).
//
// Returns the number of existing expenses that were re-stamped with the new
// manual_rate (Block 13: смена курса в настройках пересчитывает уже
// добавленные траты в secondary, чтобы итоги учитывали реальные комиссии
// за конвертацию). 0 = курс не менялся или трат в secondary нет.
export async function updateProjectCurrencies(
  formData: FormData,
): Promise<{ recalculated: number }> {
  const parsed = editCurrenciesSchema.safeParse({
    projectId: formData.get("projectId"),
    primary: formData.get("primary"),
    secondary: formData.get("secondary"),
    manualRateDisplay: formData.get("manualRateDisplay"),
  });
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Некорректные данные");
  }

  const { projectId, primary, secondary, manualRateDisplay } = parsed.data;

  if (secondary && secondary === primary) {
    throw new Error("Дополнительная валюта должна отличаться от основной");
  }

  // The user-facing input was "1 primary = X secondary". We store the
  // inverse (rate(secondary → primary)) so it lines up with the convention
  // used on every saved expense's `exchange_rate_used`. No secondary →
  // no manual override (nullable column, value gets cleared below).
  let manualRateForStorage: number | null = null;
  if (manualRateDisplay !== null && manualRateDisplay !== undefined) {
    if (!secondary) {
      throw new Error(
        "Курс можно задать только если выбрана дополнительная валюта",
      );
    }
    if (!(manualRateDisplay > 0)) {
      throw new Error("Курс должен быть положительным числом");
    }
    // 1 primary = X secondary  ⇒  1 secondary = (1/X) primary
    manualRateForStorage = 1 / manualRateDisplay;
  }

  const { supabase } = await requireUser();

  const { data: project, error: loadError } = await supabase
    .from("app_projects")
    .select("primary_currency, secondary_currency, manual_rate, payload, updated_at")
    .eq("id", projectId)
    .maybeSingle();
  if (loadError || !project) {
    throw new Error(loadError?.message ?? "Проект не найден");
  }

  const oldPrimary = project.primary_currency ?? DEFAULT_PRIMARY_CURRENCY;
  const oldSecondary = project.secondary_currency as string | null;

  // Inspect existing expenses to enforce the guard rails.
  const payload = (project.payload ?? {}) as { expenses?: unknown };
  const expenses = Array.isArray(payload.expenses)
    ? (payload.expenses as Array<{ currency?: unknown }>)
    : [];

  const expenseCurrencies = new Set<string>();
  for (const e of expenses) {
    if (e && typeof e.currency === "string" && e.currency.length === 3) {
      expenseCurrencies.add(e.currency.toUpperCase());
    } else {
      // Legacy expense with no explicit currency = treated as primary.
      expenseCurrencies.add(oldPrimary);
    }
  }

  // Rule 1: changing primary while expenses exist would corrupt history.
  if (primary !== oldPrimary && expenseCurrencies.size > 0) {
    throw new Error(
      "Основную валюту нельзя сменить — в проекте уже есть траты с зафиксированными курсами. Удалите траты или создайте новый проект.",
    );
  }

  // Rule 2: removing/changing secondary while there are expenses in the
  // *old* secondary would orphan them.
  if (
    oldSecondary &&
    secondary !== oldSecondary &&
    expenseCurrencies.has(oldSecondary)
  ) {
    throw new Error(
      `Нельзя удалить или сменить дополнительную валюту (${oldSecondary}) — в проекте есть траты в ней.`,
    );
  }

  // Block 13: если курс реально поменялся И есть секондари — переписать
  // exchange_rate_used у всех expenses в этой валюте. Это меняет старое
  // правило «история заморожена» — теперь смена курса в настройках
  // ретроактивно обновляет все траты, чтобы пользователь мог одной
  // правкой учесть реальные комиссии за конвертацию.
  //
  // Сравнение значений с защитой от FP-шума: если разница меньше 1e-12,
  // считаем что курс не менялся — не пересчитываем впустую.
  const oldManualRate =
    typeof project.manual_rate === "number" && project.manual_rate > 0
      ? project.manual_rate
      : null;
  const rateChanged =
    secondary !== null &&
    manualRateForStorage !== null &&
    (oldManualRate === null ||
      Math.abs(oldManualRate - manualRateForStorage) > 1e-12);

  let payloadForUpdate: unknown = undefined;
  let recalculated = 0;

  if (rateChanged && Array.isArray((project.payload as { expenses?: unknown })?.expenses)) {
    const fullPayload = project.payload as {
      expenses?: Array<Record<string, unknown>>;
      [k: string]: unknown;
    };
    const updatedExpenses = (fullPayload.expenses ?? []).map((expense) => {
      if (
        expense &&
        typeof expense === "object" &&
        typeof expense.currency === "string" &&
        expense.currency.toUpperCase() === secondary
      ) {
        recalculated += 1;
        return {
          ...expense,
          exchange_rate_used: manualRateForStorage,
        };
      }
      return expense;
    });
    payloadForUpdate = { ...fullPayload, expenses: updatedExpenses };
  }

  const updateRow: {
    primary_currency: string;
    secondary_currency: string | null;
    manual_rate: number | null;
    payload?: unknown;
  } = {
    primary_currency: primary,
    secondary_currency: secondary,
    // If secondary was cleared, also clear any leftover manual rate to
    // avoid an orphan override that would re-emerge if the user adds
    // a secondary again later.
    manual_rate: secondary ? manualRateForStorage : null,
  };
  if (payloadForUpdate !== undefined) {
    updateRow.payload = payloadForUpdate;
  }

  const { error: updateError } = await supabase
    .from("app_projects")
    .update(updateRow as never)
    .eq("id", projectId)
    .eq("updated_at", project.updated_at)
    .select("id")
    .single();

  if (updateError) {
    throw new Error(updateError.message);
  }

  revalidatePath(`/app/projects/${projectId}`);
  revalidatePath("/account");
  revalidatePath("/app");

  return { recalculated };
}

export async function deleteProject(formData: FormData) {
  const parsed = deleteSchema.safeParse({
    id: formData.get("id"),
  });
  if (!parsed.success) {
    throw new Error("Некорректный id");
  }

  const { supabase } = await requireUser();

  const { error } = await supabase
    .from("app_projects")
    .delete()
    .eq("id", parsed.data.id);

  if (error) {
    throw new Error(error.message);
  }

  // Block 12 polish: explicit redirect to the projects list. Without it
  // the user stayed on /app/projects/[id] which then 404'd because the
  // project no longer exists; or stayed on /app/projects with stale
  // cached entry. revalidatePath('/app/projects') just busts the cache —
  // redirect takes the user back to a safe known page.
  revalidatePath("/app/projects");
  redirect("/app/projects");
}

// Save the calculator's JSON state into the project row.
//
// Block 4 additions:
//   - Server validates that each expense.currency (when present) is one
//     of {project.primary, project.secondary}. Unknown codes → error.
//   - For expenses paid in the secondary currency, the server fetches
//     and records `exchange_rate_used` (multiplier → primary) at save
//     time. Already-set rates are preserved so history doesn't drift.
//
// Returns the new updated_at so the client can show "saved at".
export async function saveProjectPayload(
  id: string,
  payload: unknown,
  expectedUpdatedAt: string,
): Promise<SaveResult> {
  if (typeof id !== "string" || id.length === 0) {
    throw new Error("Некорректный id");
  }

  const checked = projectPayloadSchema.safeParse(payload);
  if (!checked.success) return { ok: false, reason: "error", message: "Проверьте участников, суммы и валюты трат." };
  payload = checked.data;
  const { supabase } = await requireUser();

  // Load project's currencies so we can validate & enrich.
  const { data: project, error: loadError } = await supabase
    .from("app_projects")
    .select("primary_currency, secondary_currency, manual_rate, updated_at")
    .eq("id", id)
    .single();
  if (loadError || !project) {
    throw new Error(loadError?.message ?? "Проект не найден");
  }

  if (!expectedUpdatedAt || project.updated_at !== expectedUpdatedAt) {
    return { ok: false, reason: "conflict", message: SAVE_CONFLICT_MESSAGE };
  }

  const primary = (project.primary_currency ??
    DEFAULT_PRIMARY_CURRENCY) as CurrencyCode;
  const secondary = project.secondary_currency as CurrencyCode | null;
  let manualRate =
    typeof project.manual_rate === "number" && project.manual_rate > 0
      ? project.manual_rate
      : null;

  // Safety net для legacy: если проект с secondary, но manual_rate ещё
  // не зафиксирован (старый проект, не прошедший backfill в /app), —
  // фетчим и записываем здесь. Один раз. Это гарантирует, что любая
  // следующая трата в secondary встретит уже зафиксированный курс.
  if (secondary && manualRate === null && secondary !== primary) {
    try {
      const result = await getExchangeRate(secondary, primary);
      manualRate = result.rate;
      // Persist the backfilled rate together with the guarded payload write.
      // A separate update here would invalidate our own expected version.
    } catch (err) {
      console.warn(
        `[saveProjectPayload] late backfill manual_rate ${secondary}→${primary} failed`,
        err,
      );
    }
  }

  const enrichedPayload = await enrichPayloadCurrencies(payload, {
    primary,
    secondary,
    manualRate,
  });

  const update: { payload: unknown; name?: string; manual_rate?: number } = { payload: enrichedPayload };
  if (project.manual_rate === null && manualRate !== null) update.manual_rate = manualRate;
  if (
    typeof enrichedPayload === "object" &&
    enrichedPayload !== null &&
    "projectName" in enrichedPayload
  ) {
    const candidate = (enrichedPayload as { projectName: unknown }).projectName;
    if (typeof candidate === "string" && candidate.trim().length > 0) {
      update.name = candidate.trim();
    }
  }

  const { data, error } = await supabase
    .from("app_projects")
    .update(update as never)
    .eq("id", id)
    .eq("updated_at", expectedUpdatedAt)
    .select("updated_at")
    .maybeSingle();

  if (error) return { ok: false, reason: "error", message: "Не удалось сохранить расчёт. Повторите попытку." };
  if (!data) return { ok: false, reason: "conflict", message: SAVE_CONFLICT_MESSAGE };
  return { ok: true, updatedAt: data.updated_at };
}

// Returns the current (cached or freshly fetched) exchange rate between
// two ISO codes. Used by the calculator before adding an expense in the
// secondary currency — the client stamps the rate onto the new expense
// itself so the UI shows the converted-to-primary amount immediately
// (without waiting for the next saveProjectPayload round-trip).
//
// Trust model: the server is the source of truth either way — when the
// expense reaches saveProjectPayload, if a rate is already attached the
// server preserves it (locking history); if absent, the server fetches
// and stamps. Letting the client pre-fetch is purely a latency
// optimisation, not a trust delegation.
//
// No auth required — anyone with a share-token link could also benefit
// from the same lookup, and the upstream API is public.
export async function fetchCurrentRate(
  from: string,
  to: string,
  projectId?: string,
): Promise<number> {
  if (!isCurrencyCode(from) || !isCurrencyCode(to)) {
    throw new Error("Неверный код валюты");
  }
  if (from === to) return 1;

  // If a projectId is provided and the project has a manual override
  // matching this direction (secondary → primary), use it instead of
  // hitting the live API. Keeps trip-conversion-fee assumptions stable.
  if (projectId) {
    try {
      const supabase = await createSupabaseServerClient();
      const { data: project } = await supabase
        .from("app_projects")
        .select("primary_currency, secondary_currency, manual_rate")
        .eq("id", projectId)
        .maybeSingle();
      if (
        project &&
        typeof project.manual_rate === "number" &&
        project.manual_rate > 0 &&
        project.secondary_currency === from &&
        (project.primary_currency ?? DEFAULT_PRIMARY_CURRENCY) === to
      ) {
        return project.manual_rate;
      }
    } catch (err) {
      // Non-fatal — fall through to the live fetch below.
      console.warn(
        `[fetchCurrentRate] manual_rate lookup failed for project ${projectId}`,
        err,
      );
    }
  }

  const result = await getExchangeRate(from, to);
  return result.rate;
}

// ============================================================
// Internal: currency enrichment
// ============================================================

type EnrichContext = {
  primary: CurrencyCode;
  secondary: CurrencyCode | null;
  // Optional project-level override (secondary→primary direction). When
  // present and the expense has no rate yet, we stamp this instead of
  // calling the live FX API.
  manualRate?: number | null;
};

type IncomingExpense = {
  id?: unknown;
  name?: unknown;
  amount?: unknown;
  payerId?: unknown;
  participantIds?: unknown;
  createdAt?: unknown;
  currency?: unknown;
  exchange_rate_used?: unknown;
};

async function enrichPayloadCurrencies(
  payload: unknown,
  ctx: EnrichContext,
): Promise<unknown> {
  if (typeof payload !== "object" || payload === null) {
    return payload;
  }

  const obj = payload as { expenses?: unknown };
  if (!Array.isArray(obj.expenses)) {
    return payload;
  }

  const allowed = new Set<CurrencyCode>([
    ctx.primary,
    ...(ctx.secondary ? [ctx.secondary] : []),
  ]);

  // (Block 13: rateCache был нужен когда мы фетчили live rate для каждой
  // новой траты. Теперь стампим ровно один ctx.manualRate без сетевых
  // вызовов, кэш стал лишним.)

  const enrichedExpenses = await Promise.all(
    (obj.expenses as IncomingExpense[]).map(async (expense) => {
      // Pass through if it's not even shaped like an expense — the
      // upstream normalizer in the calculator will filter it anyway.
      if (typeof expense !== "object" || expense === null) return expense;

      const rawCurrency =
        typeof expense.currency === "string" && expense.currency.trim()
          ? expense.currency.trim().toUpperCase()
          : ctx.primary; // legacy expense → assume primary

      if (!isCurrencyCode(rawCurrency)) {
        throw new Error(`Неизвестный код валюты: ${rawCurrency}`);
      }
      if (!allowed.has(rawCurrency)) {
        throw new Error(
          `Валюта ${rawCurrency} не настроена для этого проекта`,
        );
      }

      // Same as primary → multiplier is exactly 1.
      if (rawCurrency === ctx.primary) {
        return {
          ...expense,
          currency: rawCurrency,
          exchange_rate_used: 1,
        };
      }

      // Already has a captured rate from a previous save → preserve it.
      // This is the rule that keeps historical totals stable when the
      // fx rate changes later.
      const existingRate = Number(expense.exchange_rate_used);
      if (Number.isFinite(existingRate) && existingRate > 0) {
        return {
          ...expense,
          currency: rawCurrency,
          exchange_rate_used: existingRate,
        };
      }

      // Secondary currency, no rate yet — стампим **только** проектный
      // курс. Никакого live-fetch: правило в том, что курс фиксируется
      // при создании проекта (см. createProject + lazy backfill в
      // /app/page.tsx + safety net выше). Если manual_rate всё ещё
      // отсутствует — все три backfill-точки провалили fetch, и это
      // ошибка, которую видит пользователь («поправьте курс в
      // настройках»). Без этого мы бы вернулись к динамике рынка.
      if (
        !ctx.manualRate ||
        !ctx.secondary ||
        rawCurrency !== ctx.secondary
      ) {
        throw new Error(
          `Курс для ${rawCurrency} не зафиксирован на проекте. Откройте «Настройки проекта» и подставьте курс.`,
        );
      }
      return {
        ...expense,
        currency: rawCurrency,
        exchange_rate_used: ctx.manualRate,
      };
    }),
  );

  return { ...obj, expenses: enrichedExpenses };
}
