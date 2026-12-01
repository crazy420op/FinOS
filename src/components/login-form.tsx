"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";

export function LoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(null);
    try {
      const response = await fetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) });
      const body = await response.json() as { error?: { message?: string } };
      if (!response.ok) { setError(body.error?.message ?? "Unable to sign in"); return; }
      router.replace("/");
    } catch { setError("Unable to reach the server"); }
    finally { setBusy(false); }
  }
  return <form onSubmit={submit} className="w-full max-w-md space-y-5 rounded-xl border bg-card p-8 shadow-sm">
    <div><h1 className="text-2xl font-semibold">Sign in to finOS</h1><p className="mt-1 text-sm text-muted-foreground">Use your business account credentials.</p></div>
    <label htmlFor="login-email" className="block text-sm">Email<input id="login-email" name="email" className="mt-1 w-full rounded-md border bg-background p-2" type="email" autoComplete="username" autoCorrect="off" autoCapitalize="none" spellCheck={false} required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
    <label htmlFor="login-password" className="block text-sm">Password<input id="login-password" name="password" className="mt-1 w-full rounded-md border bg-background p-2" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <button type="submit" className="w-full rounded-md bg-primary px-4 py-2 text-primary-foreground disabled:opacity-50" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
  </form>;
}
