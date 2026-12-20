import React, { useEffect, useState } from "react";
import { api } from "../api";
import { exportSheet } from "../utils/sheets";

type Pay = {
  worker: string;
  hours: number;
  overtime: number;
  rate: number;
  extraRate: number;
  bonus: number;
  name: string;
  period: string;
  gross: number;
  net: number;
  tax: number;
  social: number;
  employer: number;
};
type Entry = {
  posted: string;
  ref: string;
  kind: string;
  details: Partial<Pay> & {
    document?: string;
    partner?: string;
    sku?: string;
    quantity?: number;
    parts?: { sku: string; quantity: number }[];
    lines: [string, number][];
  };
};
type Records = {
  entries: Entry[];
  trial: { account: string; debit: number; credit: number; balance: number }[];
  workers: { id: string; name: string; employee_id: string }[];
  stock: { id: string; sku: string; material: string; unit: string }[];
  docs: {
    id: number;
    name: string;
    partner_id: [number, string];
    kind: string;
    state: string;
    amount_total: number;
    amount_residual?: number;
  }[];
};
const send = <T,>(data: object) => api.post<T>("/api/erp/postings", data);
const eur = (n: number) =>
  new Intl.NumberFormat("en-MT", { style: "currency", currency: "EUR" }).format(
    n / 100,
  );
const tabs = ["Accounts", "Manufacturing", "Payroll", "Journal"] as const;
const amounts = [
  ["hours", "Regular hours"],
  ["rate", "Hourly rate"],
  ["overtime", "Overtime hours"],
  ["extraRate", "Overtime rate"],
  ["bonus", "Other earnings"],
  ["tax", "Tax withheld"],
  ["social", "Employee contributions"],
  ["employer", "Employer contributions"],
];
export function Postings({ refresh }: { refresh: () => Promise<void> }) {
  const [tab, setTab] = useState<(typeof tabs)[number]>("Accounts"),
    [db, setDb] = useState<Records>(),
    [status, message] = useState(""),
    [busy, lock] = useState(false),
    [count, resize] = useState(1),
    [pay, review] = useState<Pay>();
  async function load() {
    setDb(await send<Records>({ action: "read" }));
  }
  useEffect(() => {
    load().catch((e) => message(e.message));
  }, []);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget,
      fields = new FormData(form),
      data = Object.fromEntries(fields);
    const inputs = fields
      .getAll("component")
      .map((id, i) => ({ id, quantity: fields.getAll("used")[i] }));
    if (
      data.action !== "preview" &&
      !window.confirm(
        "Post this entry to the company journal? This changes the records immediately and cannot be undone here.",
      )
    )
      return;
    lock(true);
    message("");
    try {
      const result = await send<{ ref: string; pay?: Pay }>({
        ...data,
        inputs,
        confirmed: true,
        review: JSON.stringify(pay),
      });
      if (result.pay) {
        review(result.pay);
        return;
      }
      form.reset();
      resize(1);
      review(undefined);
      message("Posted " + result.ref);
      try {
        await Promise.all([load(), refresh()]);
      } catch {
        message("Posted " + result.ref + ". Refresh to reload records.");
      }
    } catch (e) {
      message(
        e instanceof Error ? e.message : "Check the journal before retrying.",
      );
    } finally {
      lock(false);
    }
  }
  const options = db?.stock.map((item) => (
    <option key={item.id} value={item.id}>
      {item.sku} · {item.material} ({item.unit})
    </option>
  ));
  return (
    <section className="panel posting">
      <div className="tools">
        {tabs.map((t) => (
          <button
            type="button"
            disabled={busy}
            aria-pressed={tab === t}
            key={t}
            onClick={() => {
              setTab(t);
              message("");
              review(undefined);
              resize(1);
            }}
          >
            {t}
          </button>
        ))}
        <button
          disabled={busy}
          onClick={() => {
            message("");
            load().catch((e) => message(e.message));
          }}
        >
          Reload
        </button>
      </div>
      {status && <p role="status">{status}</p>}
      {db && tab === "Accounts" && (
        <>
          <h2>Trial balance · EUR</h2>
          <div className="posting-scroll">
            <table>
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Debits</th>
                  <th>Credits</th>
                  <th>Net debit</th>
                </tr>
              </thead>
              <tbody>
                {db.trial.map((r) => (
                  <tr key={r.account}>
                    <td>{r.account}</td>
                    <td>{eur(r.debit)}</td>
                    <td>{eur(r.credit)}</td>
                    <td>{eur(r.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button
            onClick={() =>
              exportSheet(
                [
                  ["Account", "Debit EUR", "Credit EUR", "Net debit EUR"],
                  ...db.trial.map((r) => [
                    r.account,
                    r.debit / 100,
                    r.credit / 100,
                    r.balance / 100,
                  ]),
                ],
                "Trial-balance",
              )
            }
          >
            Export balance to Excel
          </button>
          <h2>Open invoices and bills</h2>
          <p>Record payments already made. No money is transferred.</p>
          {!db.docs.length && (
            <p>Create a draft invoice or supplier bill from the module menu.</p>
          )}
          {db.docs.map((r) => (
            <form
              key={r.id + "-" + r.state}
              onSubmit={submit}
              className="tools"
            >
              <input type="hidden" name="id" value={r.id} />
              <strong>
                {r.kind === "bills" ? "Supplier" : "Customer"} · {r.name} ·{" "}
                {r.partner_id[1]} ·{" "}
                {eur(Math.round((r.amount_residual ?? r.amount_total) * 100))}
              </strong>
              <input
                type="hidden"
                name="action"
                value={r.state === "draft" ? "post" : "settle"}
              />
              {r.state !== "draft" && (
                <>
                  <label>
                    Bank reference
                    <input name="ref" required />
                  </label>
                  <label>
                    Amount
                    <input
                      name="amount"
                      type="number"
                      step=".01"
                      min=".01"
                      max={r.amount_residual}
                      required
                    />
                  </label>
                </>
              )}
              <button data-slot="button" disabled={busy}>
                {r.state === "draft" ? "Post draft" : "Record payment"}
              </button>
            </form>
          ))}
        </>
      )}
      {db && tab === "Manufacturing" && (
        <form key="build" onSubmit={submit}>
          <h2>Complete a production batch</h2>
          <p>
            Use total quantities for this batch. Posting consumes components and
            receives finished goods at material cost.
          </p>
          <input type="hidden" name="action" value="production" />
          <div className="tools">
            <label>
              Batch reference
              <input required name="ref" />
            </label>
            <label>
              Finished item
              <select name="output" required>
                <option value="">Select stock</option>
                {options}
              </select>
            </label>
            <label>
              Produced
              <input
                required
                type="number"
                min=".001"
                step=".001"
                name="quantity"
              />
            </label>
          </div>
          {Array.from({ length: count }, (_, i) => (
            <div className="tools" key={i}>
              <label>
                Component {i + 1}
                <select name="component" required>
                  <option value="">Select stock</option>
                  {options}
                </select>
              </label>
              <label>
                Used
                <input
                  required
                  type="number"
                  min=".001"
                  step=".001"
                  name="used"
                />
              </label>
            </div>
          ))}
          <div className="tools">
            <button
              type="button"
              disabled={count >= 50}
              onClick={() => resize(count + 1)}
            >
              Add component
            </button>
            {count > 1 && (
              <button type="button" onClick={() => resize(count - 1)}>
                Remove last
              </button>
            )}
            <button disabled={busy} data-slot="button">
              Complete batch
            </button>
          </div>
        </form>
      )}
      {db && tab === "Payroll" && (
        <form key="pay" onSubmit={submit} onChange={() => review(undefined)}>
          <h2>Monthly payroll · EUR</h2>
          <p>
            Enter reviewed deductions and contributions from the FieldHub
            employee profile. This records the liability only. It does not file
            returns or pay employees.
          </p>
          <input
            type="hidden"
            name="action"
            value={pay ? "payroll" : "preview"}
          />
          <div className="tools">
            <label>
              Employee
              <select required name="worker">
                <option value="">Select employee</option>
                {db.workers.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} · {w.employee_id || w.id}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Month
              <input name="period" required type="month" />
            </label>
            {amounts.map(([k, label]) => (
              <label key={k}>
                {label}
                <input
                  required
                  type="number"
                  min="0"
                  step=".01"
                  name={k}
                  defaultValue="0"
                />
              </label>
            ))}
          </div>
          {pay && (
            <p>
              {pay.name} · {pay.period} · Gross {eur(pay.gross)} · Net{" "}
              {eur(pay.net)} · Employer cost {eur(pay.gross + pay.employer)}
            </p>
          )}
          <button data-slot="button" disabled={busy}>
            {pay ? "Post payroll" : "Review pay"}
          </button>
        </form>
      )}
      {db && tab === "Journal" && (
        <>
          <h2>Latest 200 postings</h2>
          {db.entries.map(({ ref, details: d, posted }) => (
            <details key={ref}>
              <summary>
                {posted.slice(0, 10)} · {ref} · {d.name || d.partner || d.sku}
              </summary>
              <p>
                {d.document}
                {d.parts?.map((p) => p.sku + " × " + p.quantity).join(", ")}
                {d.sku && " → " + d.sku + " × " + d.quantity}
              </p>
              {d.period && (
                <button
                  type="button"
                  onClick={() => {
                    const wage = d as Pay;
                    exportSheet(
                      [
                        ["Monthly pay breakdown", "EUR"],
                        ["Name", wage.name],
                        ["Worker ID", wage.worker],
                        ["Month", wage.period],
                        ["Hours", wage.hours],
                        ["Hourly rate", wage.rate / 100],
                        ["Overtime hours", wage.overtime],
                        ["Overtime rate", wage.extraRate / 100],
                        ["Other earnings", wage.bonus / 100],
                        ["Gross", wage.gross / 100],
                        ["Tax withheld", wage.tax / 100],
                        ["Employee contributions", wage.social / 100],
                        ["Net", wage.net / 100],
                        ["Employer contributions", wage.employer / 100],
                      ],
                      "Pay-" + wage.period,
                    );
                  }}
                >
                  Export pay breakdown
                </button>
              )}
              {d.lines.map(([a, v]) => (
                <p key={a}>
                  {a} · {v > 0 ? "Debit" : "Credit"} {eur(Math.abs(v))}
                </p>
              ))}
            </details>
          ))}
        </>
      )}
    </section>
  );
}
