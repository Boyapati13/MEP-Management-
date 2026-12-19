import { useState, type FormEvent } from "react";
import { authApi } from "../api";

type Props = {
  onComplete: () => Promise<void>;
  onSignOut: () => void;
};

export function RequiredPasswordChange({ onComplete, onSignOut }: Props) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSaving(true);
    try {
      await authApi.changePassword(current, next);
      await onComplete();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not change your password.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-slate-50 p-4">
      <form className="w-full max-w-sm space-y-4 rounded-2xl border border-slate-200 bg-white p-6" onSubmit={submit}>
        <h1 className="text-xl font-semibold text-slate-900">Change your password</h1>
        <p className="text-sm text-slate-600">Set a new password before opening your workspace.</p>
        <label className="block text-sm font-medium">
          Current password
          <input type="password" autoComplete="current-password" required value={current}
            onChange={(event) => setCurrent(event.target.value)} className="mt-1 w-full rounded-lg border p-2" />
        </label>
        <label className="block text-sm font-medium">
          New password (12 or more characters)
          <input type="password" autoComplete="new-password" minLength={12} required value={next}
            onChange={(event) => setNext(event.target.value)} className="mt-1 w-full rounded-lg border p-2" />
        </label>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="flex items-center justify-between gap-3">
          <button type="button" onClick={onSignOut} className="text-sm font-medium text-slate-700">Sign out</button>
          <button type="submit" disabled={saving} className="rounded-lg bg-blue-700 px-4 py-2 text-sm text-white disabled:opacity-50">
            {saving ? "Saving…" : "Change password"}
          </button>
        </div>
      </form>
    </main>
  );
}
