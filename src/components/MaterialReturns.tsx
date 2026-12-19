import React, { useEffect, useState } from "react";
import { api } from "../api";
type Line = {
  id: string;
  order_id: string;
  receipt_id: string;
  sku: string;
  material: string;
  unit: string;
  available: number;
};
type Transfer = Line & {
  project: string;
  project_id: string;
  ref: string;
  reason: string;
  quantity: number;
  sent: string;
  state: string;
  sent_by: string;
  received_by?: string;
  resolved_at?: string;
};
type Book = { options: Line[]; history: Transfer[] };
const endpoint = "/api/warehouse/returns";
const requestKey = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
export function MaterialReturns({
  project,
  changed,
}: {
  project?: string;
  changed: () => void;
}) {
  const [book, setBook] = useState<Book>(),
    [notice, setNotice] = useState(""),
    [busy, lock] = useState(false),
    [selected, select] = useState(""),
    [key, renew] = useState(requestKey);
  const line = book?.options.find((x) => x.id === selected);
  const url =
    endpoint + (project ? "?project=" + encodeURIComponent(project) : "");
  async function reload() {
    setBook(await api.get<Book>(url));
  }
  useEffect(() => {
    reload().catch((e) => setNotice(e.message));
  }, [url]);
  async function act(action: string, detail: object, question: string) {
    if (busy || !confirm(question)) return;
    lock(true);
    setNotice("");
    try {
      const result = await api.post<{ ref: string }>(endpoint, {
        project,
        action,
        ...detail,
      });
      renew(requestKey());
      select("");
      setNotice(
        result.ref +
          " · " +
          (
            {
              send: "In transit",
              receive: "Received into warehouse",
              cancel: "Restored to site stock",
            } as Record<string, string>
          )[action],
      );
      changed();
      try {
        await reload();
      } catch {
        setNotice(result.ref + " saved. Refresh for current balances.");
      }
    } catch (e) {
      setNotice(
        e instanceof Error ? e.message : "Refresh and check the return status.",
      );
    } finally {
      lock(false);
    }
  }
  return (
    <section className="store-box space-y-3">
      <div className="store-row">
        <b className="mr-auto">
          {project ? "Return to warehouse" : "Project returns"}
        </b>
        <button
          type="button"
          className="ops-tab"
          disabled={busy}
          onClick={() => reload().catch((e) => setNotice(e.message))}
        >
          Refresh returns
        </button>
      </div>
      {notice && <p role="status">{notice}</p>}
      {project && book && (
        <>
          {book.options.length ? (
            <form
              key={key}
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!line) return;
                const data = new FormData(e.currentTarget),
                  quantity = Number(data.get("quantity"));
                act(
                  "send",
                  {
                    issue: line.id,
                    quantity,
                    reason: data.get("reason"),
                    requestId: key,
                  },
                  "Dispatch " +
                    quantity +
                    " " +
                    line.unit +
                    " of " +
                    line.material +
                    " from site stock to the warehouse?",
                );
              }}
            >
              <label>
                Original warehouse delivery
                <select
                  className="w-full"
                  required
                  value={selected}
                  onChange={(e) => select(e.target.value)}
                >
                  <option value="">Choose material and receipt</option>
                  {book.options.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.sku} · {o.material} · {o.order_id} /{" "}
                      {o.receipt_id.slice(0, 8)} · {o.available} {o.unit}{" "}
                      available
                    </option>
                  ))}
                </select>
              </label>
              <div className="store-row">
                <input
                  aria-label="Return quantity"
                  name="quantity"
                  type="number"
                  step=".001"
                  min=".001"
                  max={line?.available}
                  required
                  placeholder="Quantity"
                />
                <input
                  aria-label="Return reason"
                  name="reason"
                  maxLength={200}
                  required
                  placeholder="Reason and condition"
                />
                <button className="store-btn" disabled={busy || !line}>
                  Send to warehouse
                </button>
              </div>
              <p>
                Dispatch removes the quantity from site stock. The warehouse
                counts it only after receipt.
              </p>
            </form>
          ) : (
            <p>No signed warehouse deliveries with remaining project stock.</p>
          )}
        </>
      )}
      {book && !book.history.length && !project && (
        <p>No project returns yet.</p>
      )}
      {book?.history.map((row) => (
        <article key={row.ref} className="border-t py-2 space-y-1">
          <strong>
            {row.ref} · {row.state}
          </strong>
          <p>
            {row.project} · {row.order_id} · {row.sku} {row.material} ·{" "}
            {row.quantity} {row.unit}
          </p>
          <p>
            {row.reason} · Sent by {row.sent_by} ·{" "}
            {new Date(row.sent).toLocaleString()}
          </p>
          {row.resolved_at && (
            <p>
              {row.state} by {row.received_by} ·{" "}
              {new Date(row.resolved_at).toLocaleString()}
            </p>
          )}
          {!project && row.state === "In transit" && (
            <div className="store-row">
              <button
                className="store-btn"
                disabled={busy}
                onClick={() =>
                  act(
                    "receive",
                    { reference: row.ref, project: row.project_id },
                    "Confirm physical receipt of " +
                      row.quantity +
                      " " +
                      row.unit +
                      " of " +
                      row.material +
                      "?",
                  )
                }
              >
                Receive into warehouse
              </button>
              <button
                className="ops-tab"
                disabled={busy}
                onClick={() =>
                  act(
                    "cancel",
                    { reference: row.ref, project: row.project_id },
                    "Confirm these materials are back on site and restore them to project stock?",
                  )
                }
              >
                Cancel and restore to site
              </button>
            </div>
          )}
        </article>
      ))}
    </section>
  );
}
