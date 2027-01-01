import { useState } from "react";
import { Banknote, Send } from "lucide-react";
import { api, jsonBody } from "@/lib/api";
import { Notice, field, button, card, todayKey } from "@/components/workforce/primitives";

export function EmployeeAdvanceRequestForm({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const values = new FormData(form);
      const result = await api<{ amountPaise: number }>("payroll/advance-requests", {
        method: "POST",
        body: jsonBody({
          amount: values.get("amount"),
          neededBy: values.get("neededBy"),
          reason: values.get("reason"),
        }),
      });
      form.reset();
      setMessage(`Advance request for ₹${(result.amountPaise / 100).toLocaleString("en-IN")} submitted for administrator review.`);
      onDone();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The advance request could not be submitted.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={card}>
      <div className="flex items-start gap-3">
        <span className="rounded-xl bg-emerald-50 p-2 text-emerald-700"><Banknote size={19} /></span>
        <div>
          <h3 className="font-bold text-slate-900">Request a salary advance</h3>
          <p className="mt-1 text-sm leading-6 text-slate-500">Submit the amount and explain why you need it. It will not be added to payroll unless the administrator approves it and records the actual payment date.</p>
        </div>
      </div>
      <form onSubmit={submit} className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-semibold text-slate-600">Amount (₹)
          <input className={field + " mt-1"} type="number" name="amount" min="0.01" max="10000000" step="0.01" required placeholder="e.g. 2500.00" />
        </label>
        <label className="text-xs font-semibold text-slate-600">Date needed
          <input className={field + " mt-1"} type="date" name="neededBy" min={todayKey()} required />
        </label>
        <label className="text-xs font-semibold text-slate-600 sm:col-span-2">Reason
          <textarea className={field + " mt-1 min-h-24"} name="reason" minLength={12} maxLength={500} required placeholder="Explain why you need the advance (at least 12 characters)." />
        </label>
        <div className="sm:col-span-2">
          <button className={button} disabled={busy}><Send size={15} />{busy ? "Submitting…" : "Submit advance request"}</button>
        </div>
      </form>
      {error && <div className="mt-3"><Notice tone="error" message={error} /></div>}
      {message && <div className="mt-3"><Notice tone="success" message={message} /></div>}
    </section>
  );
}
