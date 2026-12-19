import { useEffect, useState } from "react";
import { api } from "../api";
import { ArrowUpRight, RefreshCw } from "lucide-react";

const labels = {
  customers: "Customers",
  quotes: "Quotations & sales",
  tasks: "Project tasks",
  people: "Employees",
  inventory: "Warehouse items",
  projectOrders: "Project orders",
};

export default function BusinessSummary({
  open,
}: {
  open: (view: string) => void;
}) {
  const [counts, setCounts] = useState<Record<string, number>>();
  const [error, setError] = useState(false);
  const [revision, refresh] = useState(0);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let current = true;
    setLoading(true);
    setError(false);
    api
      .post<{ counts: Record<string, number> }>("/api/erp/work", {
        action: "summary",
      })
      .then((result) => {
        if (current) setCounts(result.counts);
      })
      .catch(() => {
        if (current) {
          setCounts(undefined);
          setError(true);
        }
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [revision]);
  return (
    <section aria-label="Business records" aria-busy={loading}>
      <div className="flex items-center justify-between mb-2">
        <h2 className="text-sm font-semibold">
          Business records · All projects
        </h2>
        <button
          type="button"
          className="inline-flex items-center gap-2 text-sm p-2"
          disabled={loading}
          onClick={() => refresh((n) => n + 1)}
        >
          <RefreshCw size={14} className={loading ? "animate-spin" : ""} />{" "}
          Refresh totals
        </button>
      </div>
      {error && (
        <p role="alert">Business totals unavailable. Refresh to retry.</p>
      )}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        {counts &&
          Object.entries(labels).map(
            ([key, label]) =>
              typeof counts[key] === "number" && (
                <button
                  key={key}
                  type="button"
                  className="text-left rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900 p-3 hover:border-blue-500"
                  onClick={() => open(key)}
                >
                  <span className="flex items-center justify-between text-xs font-medium">
                    {label}
                    <ArrowUpRight size={14} />
                  </span>
                  <strong className="block text-xl mt-1 tabular-nums">
                    {counts[key].toLocaleString()}
                  </strong>
                </button>
              ),
          )}
      </div>
    </section>
  );
}
