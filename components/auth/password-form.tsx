"use client";
import { useActionState } from "react";
import Link from "next/link";
import { requestPasswordReset, resetPassword } from "@/app/auth/actions";
import { emptyAuthFormState } from "@/app/auth/state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
export function PasswordForm({ mode }: { mode: "request" | "reset" }) {
  const [state, action, pending] = useActionState(mode === "request" ? requestPasswordReset : resetPassword, emptyAuthFormState);
  return <form action={action} className="grid gap-4 mt-6">
    {state.status !== "success" ? <>{mode === "request" ? <label>Email<Input name="email" type="email" autoComplete="email" required /></label> : <><label>Новый пароль<Input name="password" type="password" minLength={8} maxLength={128} autoComplete="new-password" required /></label><label>Повторите пароль<Input name="confirmation" type="password" minLength={8} maxLength={128} autoComplete="new-password" required /></label></>}
    <Button type="submit" disabled={pending}>{pending ? "Подождите…" : mode === "request" ? "Отправить ссылку" : "Сохранить пароль"}</Button></> : null}
    {state.message ? <p role={state.status === "error" ? "alert" : "status"} className={state.status === "error" ? "text-danger" : "text-ink"}>{state.message}</p> : null}
    <Link className="text-accent underline" href={state.status === "success" && mode === "reset" ? "/app/projects" : "/auth/sign-in"}>{state.status === "success" && mode === "reset" ? "К моим проектам" : "Вернуться ко входу"}</Link>
  </form>;
}
