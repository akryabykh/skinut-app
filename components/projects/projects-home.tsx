"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { Plus, ArrowRight, Pin, Settings, Users, Receipt } from "lucide-react";
import { AppHeader } from "@/components/app-header/app-header";
import { GuestImportBanner } from "@/components/guest-import-banner";
import { LinkButton } from "@/components/ui/button";
import { getProjectsHome, pinProject, type ProjectsHomeData } from "@/app/app/projects/home-actions";
import { calculateBalances } from "@/lib/split-calculator";
import { formatMoney } from "@/lib/currencies";
import { PROJECT_STATUS_LABELS, type ProjectIndexItem } from "@/lib/project-data";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { subscribeToProject } from "@/lib/project-realtime";
const date = (value: string) => new Date(value.length === 10 ? `${value}T12:00:00` : value).toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
function period(item: { starts_on: string | null; ends_on: string | null }) { return item.starts_on ? `${date(item.starts_on)}${item.ends_on ? ` — ${date(item.ends_on)}` : ""}` : null; }
export function ProjectsHome({ initial, userId, displayName, email, avatarUrl }: { initial: ProjectsHomeData; userId: string; displayName: string; email: string; avatarUrl: string | null }) {
  const [home, setHome] = useState(initial);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const refreshing = useRef(false), again = useRef(false), active = useRef(true);
  
  const refresh = async () => {
    if (!active.current) return;
    if (refreshing.current) { again.current = true; return; }
    refreshing.current = true;
    try { const data = await getProjectsHome(); if (active.current) { setHome(data); setError(""); } }
    catch { if (active.current) setError("Не удалось обновить проекты. Показана последняя загруженная версия."); }
    finally { refreshing.current = false; if (again.current && active.current) { again.current = false; void refresh(); } }
  };
  const refreshRef = useRef(refresh); refreshRef.current = refresh;
  const topics = home.items.map(item => item.live_token).sort().join(",");
  useEffect(() => { active.current = true; setHome(initial); return () => { active.current = false; }; }, [userId, initial]);
  useEffect(() => {
    const client = createSupabaseBrowserClient();
    const stops = topics.split(",").filter(Boolean).map(topic => subscribeToProject(client, topic, () => { void refreshRef.current(); }, () => {}));
    const focus = () => { if (document.visibilityState === "visible") void refreshRef.current(); };
    const online = () => { void refreshRef.current(); };
    const auth = client.auth.onAuthStateChange(event => { if (event === "SIGNED_OUT") { setHome({ items: [], featured: null }); } });
    document.addEventListener("visibilitychange", focus); window.addEventListener("online", online);
    return () => { stops.forEach(stop => stop()); auth.data.subscription.unsubscribe(); document.removeEventListener("visibilitychange", focus); window.removeEventListener("online", online); };
  }, [topics, userId]);
  function pin(item: ProjectIndexItem) {
    if (pending) return;
    startTransition(async () => { try { await pinProject(item.id, !item.pinned); await refreshRef.current(); } catch { setError("Не удалось закрепить проект. Повторите попытку."); } });
  }
  const featured = home.featured;
  const featuredItem = home.items.find(item => item.id === featured?.id);
  const balance = featured ? calculateBalances(featured.payload.people, featured.payload.expenses, featured.primary_currency).find(person => person.personId === userId)?.amount : undefined;
  const others = home.items.filter(item => item.id !== featured?.id);
  const rows = (items: ProjectIndexItem[]) => items.map(item => <li key={item.id} className="flex items-center gap-3 py-4 border-b border-line">
    <Link href={`/app?project=${item.id}`} className="flex-1 min-w-0 group"><p className="font-semibold truncate group-hover:text-accent">{item.name}</p><p className="text-xs text-muted mt-1">{period(item) ? `${period(item)} · ` : ""}{item.member_count} с доступом · {item.expense_count} трат · {date(item.updated_at)}</p><p className="text-xs mt-1">{PROJECT_STATUS_LABELS[item.status]}</p></Link>
    <button type="button" className="min-h-11 min-w-11 flex items-center justify-center rounded-control hover:bg-surface-strong disabled:opacity-50" disabled={pending} aria-label={item.pinned ? `Открепить ${item.name}` : `Закрепить ${item.name}`} aria-pressed={item.pinned} onClick={() => pin(item)}><Pin size={16} className={item.pinned ? "text-accent" : "text-muted"} /></button>
    <Link href={`/app/projects/${item.id}`} aria-label={`Настройки проекта «${item.name}»`} className="min-h-11 min-w-11 flex items-center justify-center rounded-control border border-line bg-white"><Settings size={16} /></Link>
  </li>);
  return <main className="mx-auto w-full max-w-[900px] px-4 sm:px-6 pt-[calc(env(safe-area-inset-top)+24px)] pb-16">
    <AppHeader displayName={displayName} email={email} avatarUrl={avatarUrl} active="projects" />
    <GuestImportBanner />
    <div className="flex flex-wrap items-end justify-between gap-4 mb-6"><div><p className="text-xs uppercase tracking-widest text-muted mb-2">Ваши расчёты</p><h1 className="text-3xl sm:text-4xl font-bold tracking-tight">{home.items.length ? "Продолжим?" : "С чего начнём?"}</h1></div><LinkButton href="/app/projects/new" variant="secondary"><Plus size={17} />Новый расчёт</LinkButton></div>
    {error ? <p role="alert" className="mb-4 text-danger text-sm">{error} <button className="underline" onClick={() => { void refreshRef.current(); }}>Повторить</button></p> : null}
    {featured && featuredItem ? <section className="rounded-[20px] bg-white border border-line p-5 sm:p-8 mb-7" aria-label="Текущий проект">
      <div className="flex items-center justify-between gap-3 mb-5"><span className="text-xs font-semibold text-accent rounded-full bg-accent-soft px-3 py-1.5">{featuredItem.pinned ? "Закреплённый проект" : "Последний активный"}</span><button aria-label={featuredItem.pinned ? "Открепить текущий проект" : "Закрепить текущий проект"} aria-pressed={featuredItem.pinned} disabled={pending} className="flex gap-2 items-center min-h-11 px-2 text-xs text-muted" onClick={() => pin(featuredItem)}><Pin size={15} />{featuredItem.pinned ? "Открепить" : "Закрепить"}</button></div>
      <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">{featured.name}</h2><p className="text-sm text-muted mt-2 flex flex-wrap items-center gap-2"><Users size={15} />{period(featured) ? `${period(featured)} · ` : ""}{featured.payload.people.map(person => person.name).slice(0,4).join(", ")}{featured.payload.people.length > 4 ? ` и ещё ${featured.payload.people.length - 4}` : ""}</p>
      <div className="my-6"><p className="text-sm text-muted">{balance === undefined ? "Личный баланс не определён" : balance > 0 ? "Вам должны по расчёту" : balance < 0 ? "Вы должны по расчёту" : "Ваш баланс по расчёту"}</p><p className="text-4xl font-bold tracking-tight font-mono tabular-nums mt-1">{balance === undefined ? "—" : formatMoney(Math.abs(balance),featured.primary_currency,{compact:true})}</p><p className="text-xs text-muted mt-2">{PROJECT_STATUS_LABELS[featured.status]}. Фактические переводы денег пока не учитываются.</p></div>
      <p className="text-sm text-muted flex gap-2 items-center"><Receipt size={15} />Последнее изменение: {featuredItem.last_actor} · {date(featured.updated_at)}</p>
      <div className="flex flex-wrap gap-3 mt-6">{featured.can_edit ? <LinkButton href={`/app?project=${featured.id}#expense-form`}><Plus size={17} />Добавить трату</LinkButton> : null}<LinkButton href={`/app?project=${featured.id}#summary`} variant="secondary">Кто кому должен<ArrowRight size={16} /></LinkButton><Link href={`/app/projects/${featured.id}`} className="text-sm self-center text-muted underline underline-offset-4 min-h-11 inline-flex items-center">Настройки</Link></div>
    </section> : !home.items.length ? <section className="rounded-card border border-dashed border-line p-8 sm:p-12 text-center bg-white mb-6"><h2 className="text-xl font-bold">Разделите расходы без таблиц</h2><p className="text-muted my-4">Создайте расчёт для поездки, семьи или общей покупки. Добавьте людей, первый расход и пригласите остальных по ссылке.</p><LinkButton href="/app/projects/new">Создать первый расчёт<ArrowRight size={17} /></LinkButton></section> : <p className="text-muted mb-6">Активных расчётов нет. Создайте новый или откройте завершённый из списка.</p>}
    {others.some(item => item.status !== "archived") ? <section><h2 className="text-base font-semibold">Другие расчёты</h2><ul>{rows(others.filter(item => item.status !== "archived"))}</ul></section> : null}
    {others.some(item => item.status === "archived") ? <details className="mt-6" open={!featured}><summary className="text-sm font-semibold py-3 cursor-pointer">Завершённые расчёты · {others.filter(item => item.status === "archived").length}</summary><ul>{rows(others.filter(item => item.status === "archived"))}</ul></details> : null}
  </main>;
}
