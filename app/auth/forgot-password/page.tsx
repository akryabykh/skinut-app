import { Brand } from "@/components/brand";
import { PasswordForm } from "@/components/auth/password-form";
export default function PasswordPage() { return <main className="max-w-md mx-auto p-6 py-12"><Brand href="/" /><h1 className="text-3xl font-bold mt-8">Восстановление пароля</h1><PasswordForm mode="request" /></main>; }
