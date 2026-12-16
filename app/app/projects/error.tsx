"use client";
import Link from "next/link";
export default function ProjectsError({ reset }: { reset: () => void }) {
  return <main className="max-w-xl mx-auto px-6 py-16" role="alert">
    <h1 className="text-2xl font-bold">Не удалось открыть проекты</h1>
    <p className="mt-4 text-muted">Попробуйте ещё раз. Если ошибка повторяется, вернитесь позже.</p>
    <div className="flex gap-5 mt-6"><button className="text-accent underline" onClick={reset}>Повторить</button><Link href="/" className="text-accent underline">На главную</Link></div>
  </main>;
}
