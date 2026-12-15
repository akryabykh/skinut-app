"use client";
import { useState, type FormEvent } from "react";
import { updateProjectWorkflow } from "@/app/app/projects/home-actions";
import { PROJECT_STATUS_LABELS, type ProjectSnapshot } from "@/lib/project-data";
import { Button } from "@/components/ui/button";
export function ProjectWorkflow({ project }: { project: ProjectSnapshot }) {
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, setPending] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (pending) return;
    const data = new FormData(event.currentTarget); setPending(true); setResult(null);
    try { setResult(await updateProjectWorkflow(data)); }
    catch { setResult({ ok: false, message: "Не удалось сохранить. Проверьте соединение." }); }
    finally { setPending(false); }
  }
  return <section className="rounded-card border border-line bg-white p-5"><h2 className="text-lg font-bold mb-2">Состояние и период</h2>
    <p className="text-sm text-muted mb-4">Завершение отмечается вручную. Приложение пока не учитывает фактические переводы денег.</p>
    <form key={project.updated_at} onSubmit={submit} className="grid gap-4">
      <input type="hidden" name="id" value={project.id} /><input type="hidden" name="version" value={project.updated_at} />
      <label className="grid gap-1 text-sm">Состояние<select name="status" defaultValue={project.status} className="rounded-control border border-line p-3 bg-white">{Object.entries(PROJECT_STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <div className="grid sm:grid-cols-2 gap-3"><label className="grid gap-1 text-sm">Начало, необязательно<input name="starts" type="date" defaultValue={project.starts_on ?? ""} className="rounded-control border border-line p-3" /></label><label className="grid gap-1 text-sm">Окончание, необязательно<input name="ends" type="date" defaultValue={project.ends_on ?? ""} className="rounded-control border border-line p-3" /></label></div>
      {result ? <p role={result.ok ? "status" : "alert"} className={result.ok ? "text-sm" : "text-sm text-danger"}>{result.message}</p> : null}
      <div><Button type="submit" disabled={pending}>{pending ? "Сохраняем…" : "Сохранить состояние"}</Button></div>
    </form>
  </section>;
}
