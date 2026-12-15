"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { ExpenseCalculator } from "@/components/expense-calculator";
import { getProjectSnapshot } from "@/app/app/projects/live-actions";
import type { ProjectSnapshot } from "@/lib/project-data";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
// Memory only, scoped by authenticated identity and capability. No private
// HTML/service-worker cache and no cross-user localStorage snapshots.
const snapshots = new Map<string, ProjectSnapshot>();
export function ProjectWorkspace({ projectId, anonToken, userId }: { projectId?: string; anonToken?: string; userId: string }) {
  const key = `${userId}:${projectId ?? anonToken}`;
  const [snapshot, setSnapshot] = useState<ProjectSnapshot | null>(() => snapshots.get(key) ?? null);
  const [error, setError] = useState("");
  const [missing, setMissing] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    getProjectSnapshot(projectId ? { id: projectId } : { token: anonToken }).then(data => {
      if (!active) return;
      if (!data) { snapshots.delete(key); setSnapshot(null); setMissing(true); return; }
      snapshots.set(key, data); setSnapshot(data); setError("");
    }).catch(() => { if (active) setError("Не удалось обновить расчёт. Проверьте соединение."); });
    const { data: listener } = createSupabaseBrowserClient().auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT" || event === "SIGNED_IN") snapshots.clear();
      if (active && userId !== "anonymous" && (event === "SIGNED_OUT" || (event === "SIGNED_IN" && session?.user.id !== userId))) { setSnapshot(null); setMissing(true); }
    });
    return () => { active = false; listener.subscription.unsubscribe(); };
  }, [key, projectId, anonToken, userId, attempt]);
  if (missing) return <main className="max-w-xl mx-auto p-6"><h1 className="text-2xl font-bold">Расчёт недоступен</h1><p className="my-4">Ссылка отозвана, срок хранения истёк или у вас больше нет доступа.</p><Link href="/app/projects" className="text-accent">К моим проектам</Link></main>;
  if (!snapshot) return <main className="max-w-3xl mx-auto p-6" aria-live="polite"><h1 className="text-2xl font-bold">Открываем расчёт…</h1>{error ? <p role="alert" className="mt-4">{error} <button className="text-accent underline" onClick={() => setAttempt(value => value + 1)}>Повторить</button></p> : <p className="mt-3 text-muted">Загружаем участников и расходы.</p>}</main>;
  return <>{error ? <p role="status" className="max-w-3xl mx-auto p-3 text-danger">{error} Показана последняя загруженная версия.</p> : null}<ExpenseCalculator
    projectId={projectId} anonToken={anonToken} initialUpdatedAt={snapshot.updated_at}
    initialName={snapshot.name} initialPayload={snapshot.payload as never}
    initialSnapshot={snapshot} userId={userId}
    canEdit={snapshot.can_edit} primaryCurrency={snapshot.primary_currency}
    secondaryCurrency={snapshot.secondary_currency} currentRate={snapshot.manual_rate}
    shareToken={snapshot.share_token} anonExpiresAt={snapshot.expires_at}
    anonIsAuthenticated={userId !== "anonymous"} anonProjectClaimed={snapshot.is_claimed}
    userDisplayName={snapshot.profile.display_name ?? "Участник"}
    userAvatarUrl={snapshot.profile.avatar_url} userEmail={snapshot.profile.email ?? undefined}
    onAccessLost={() => snapshots.delete(key)}
    onSnapshot={(data) => { snapshots.set(key, data); }}
  /></>;
}
