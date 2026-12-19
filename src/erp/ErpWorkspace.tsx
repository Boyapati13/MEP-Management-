"use client";
import { WarehouseCatalogue } from "./WarehouseCatalogue";
import {Postings} from "./Postings";
import { Calendar } from "./calendar";
import React, { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Boxes,
  BriefcaseBusiness,
  CalendarDays,
  ChartNoAxesCombined,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Factory,
  FileText,
  FolderKanban,
  LayoutDashboard,
  Moon,
  Package,
  Plus,
  RefreshCw,
  Search,
  ShoppingCart,
  Sun,
  Truck,
  Users,
  X,
  Clock3,
  Receipt,
  Download,
  type LucideIcon,
} from "lucide-react";
import { api as fieldHub } from "../api";
import "./erp.css";
function Button(props: React.ComponentProps<"button">) {
  return <button data-slot="button" {...props} />;
}

type Cell = number | string | boolean | [number, string];
type Row = { id: number } & Record<string, Cell>;
type Snapshot = {
  native?: boolean;
  personal?: boolean;
  sales_manager: boolean;
  warehouse_import?: boolean;
  purchase_manager?: boolean;
  production_manager?: boolean;
  company: number;
  companies: { id: number; name: string }[];
  currency: string;
  user: string;
  views: Record<string, Row[]>;
  stages: { name: string; id: number; is_won: boolean }[];
  writable: string[];
};
const sections: Record<string, [string, LucideIcon, string][]> = {
  Workspace: [
    ["postings", Receipt, "Accounting and payroll"],
    ["calendar", CalendarDays, "Calendar"],
    ["pipeline", ChartNoAxesCombined, "Pipeline"],
    ["customers", Users, "Customers"],
    ["quotes", FileText, "Quotations"],
  ],
  Operations: [
    ["products", Package, "Products"],
    ["vendors", Truck, "Vendors"],
    ["orders", ShoppingCart, "Supplier RFQs"],
    ["inventory", Boxes, "Warehouse stock"],
    ["projectStock", Boxes, "Project stock"],
    ["projectOrders", ShoppingCart, "Project orders"],
    ["projectBills", Receipt, "Project bills"],
    ["transfers", Truck, "Transfers"],
    ["manufacturing", Factory, "Manufacturing"],
  ],
  Warehouse: [
    ["warehouses", Boxes, "Warehouses"],
    ["lots", Boxes, "Lots and serials"],
    ["reorder", Boxes, "Reordering rules"],
    ["scrap", Boxes, "Scrap movements"],
    ["landed", Boxes, "Landed costs"],
    ["agreements", Boxes, "Purchase agreements"],
  ],
  Production: [
    ["boms", Factory, "Bills of materials"],
    ["centres", Factory, "Work centres"],
    ["workorders", Factory, "Work orders"],
    ["equipment", Factory, "Equipment"],
    ["maintenance", Factory, "Maintenance requests"],
    ["repairs", Factory, "Repairs"],
    ["fleet", Factory, "Fleet"],
    ["services", Factory, "Vehicle services"],
  ],
  Recruitment: [
    ["departments", Users, "Departments"],
    ["jobs", Users, "Job positions"],
    ["applicants", Users, "Applicants"],
  ],
  Accounting: [
    ["journals", Receipt, "Journals"],
    ["entries", Receipt, "Journal entries"],
    ["payments", Receipt, "Payments"],
    ["creditnotes", Receipt, "Credit notes"],
  ],
  Commerce: [
    ["pos", ShoppingCart, "Point of sale orders"],
    ["sessions", ShoppingCart, "POS sessions"],
    ["stores", ShoppingCart, "Points of sale"],
    ["websites", ShoppingCart, "Websites"],
    ["weborders", ShoppingCart, "Online orders"],
  ],
  Outreach: [
    ["events", CalendarDays, "Events"],
    ["campaigns", CalendarDays, "Email campaigns"],
    ["surveys", CalendarDays, "Surveys"],
  ],
  Finance: [
    ["invoices", Receipt, "Invoices"],
    ["bills", FileText, "Vendor bills"],
    ["expenses", BriefcaseBusiness, "Expenses"],
  ],
  Delivery: [
    ["projects", FolderKanban, "Projects"],
    ["tasks", ClipboardList, "Tasks"],
    ["packages", FolderKanban, "Work packages"],
    ["people", Users, "Employees"],
    ["leave", CalendarDays, "Leave"],
    ["attendance", Clock3, "Attendance"],
    ["timesheets", Clock3, "Timesheets"],
  ],
};
const editPages = {packages:"work-packages",projects:"projects",tasks:"tasks",people:"workers",attendance:"workforce",leave:"leave",inventory:"warehouse",transfers:"warehouse",projectStock:"inventory",projectOrders:"procurement",projectBills:"boq",timesheets:"workforce"} as const;
sections["Linked system · read only"] = Object.values(sections).flat()
  .filter(([key])=>Object.hasOwn(editPages,key))
  .map(([key,icon,label])=>["archive_"+key,icon,"Linked · "+label]);
const names = Object.fromEntries(
  Object.values(sections)
    .flat()
    .map(([k, , title]) => [k, title]),
);
const create: Record<string, string> = {
  customers: "customer",
  vendors: "vendor",
  products: "product",
  pipeline: "opportunity",
  quotes: "quotation",
  orders: "request for quotation",
  invoices: "invoice draft",
  bills: "bill draft",
  projects: "link FieldHub project",
  timesheets: "time entry",
  departments: "department",
  jobs: "job position",
  equipment: "equipment",
  maintenance: "maintenance request",
  surveys: "survey",
  centres: "work centre",
  boms: "bill of materials",
  manufacturing: "manufacturing draft",
};
const display = (v?: Cell) =>
  Array.isArray(v) ? v[1] : v === false || v == null ? "" : String(v);
const rel = (v?: Cell) => (Array.isArray(v) ? v[0] : 0);
const keys: Record<string, string> = {
  name: "Name",
  partner_id: "Contact",
  stage_id: "Stage",
  date_deadline: "Due",
  expected_revenue: "Expected value",
  amount_total: "Total",
  amount_residual: "Balance",
  default_code: "SKU",
  currency_id: "Currency",
  date_order: "Order date",
  opportunity_id: "Opportunity",
};
const label = (v: string) =>
  keys[v] ||
  v
    .replace(/_id$/, "")
    .replaceAll("_", " ")
    .replace(/^./, (s) => s.toUpperCase());
function download(view: string, cols: string[], rows: Row[]) {
  const line = (values: string[]) =>
    values
      .map(
        (v) =>
          '"' +
          (/^[\s]*[=+@-]/.test(v) ? "'" : "") +
          v.replaceAll('"', '""') +
          '"',
      )
      .join(",");
  const blob = new Blob(
    [
      "\uFEFF" +
        [
          line(cols.map(label)),
          ...rows.map((r) => line(cols.map((k) => display(r[k])))),
        ].join("\r\n"),
    ],
    { type: "text/csv;charset=utf-8" },
  );
  const link = document.createElement("a");
  link.download = view + ".csv";
  link.href = URL.createObjectURL(blob);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 2000);
}
export default function ErpWorkspace({
  project, navigate, initialView,
}: {
  navigate:(page: typeof editPages[keyof typeof editPages] | "dashboard")=>void;
  initialView?:string;
  project?: { id: string; name: string };
}) {
  const [db, setDb] = useState<Snapshot>(),
    [view, setView] = useState(initialView || ""),
    [busy, setBusy] = useState(true),
    [error, setError] = useState("");
  const [query, filter] = useState(""),
    [sort, order] = useState(""),
    [hidden, hide] = useState<string[]>([]),
    [dark, theme] = useState(false);
  const [search, find] = useState(""),
    [form, open] = useState(""),
    [board, setBoard] = useState(true);
  const [preview, setPreview] = useState<{
    preview: { name: string; email: string; phone: string }[];
    token: string;
    csv: string;
  }>();
  const [partner, setPartner] = useState(""),
    [price, setPrice] = useState(""),
    [notice, notify] = useState("");
  const [stock, setStock] = useState<React.ComponentProps<typeof WarehouseCatalogue>["items"]>([]);
  const [lines, setLines] = useState([0]);
  const [choices,setChoices]=useState<{
    project:string;
    people:Array<{id:string;name:string;employee_id:string;trade:string}>;
    tasks:Array<{id:string;title:string;wbs_code:string;package:string}>;
  }>();
  const modal = useRef<HTMLDialogElement>(null),
    palette = useRef<HTMLDialogElement>(null);
  function api(action: string, data: object = {}, _company?: number) {
    return fieldHub.post<any>("/api/erp/work", { action, data });
  }
  const inFlight = useRef(false);
  async function run(task: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    notify("");
    try {
      await task();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  async function read(company = db?.company) {
    applySnapshot(await api("read", {}, company));
  }
  function applySnapshot(next:Snapshot) {
    const postings = next.native && !next.personal;
    setView(current=> (Object.hasOwn(next.views,current) || current==="calendar" || (current==="postings" && postings))
      ? current : postings ? "postings" : next.views.pipeline ? "pipeline" : "calendar");
    setDb(next);
  }
  useEffect(() => {
    theme(localStorage.fieldHubErpTheme === "night");
    api("read")
      .then(applySnapshot)
      .catch((e) => {
        setError(e.message);
      })
      .finally(() => setBusy(false));
  }, []);
  function go(k: string, q = "") {
    setView(k);
    filter(q);
    order("");
    hide([]);

    palette.current?.close();
    setError("");
    notify("");
  }
  function start(k: string) {
    setError("");
    setPartner("");
    setPrice("");
    setLines([0]);
    if(k==="timesheets") {
      if(!project){setError("Select a FieldHub project first.");return}
      run(async()=>{
        const result=await fieldHub.get<NonNullable<typeof choices>>("/api/worker_time_allocations/options?project_id="+encodeURIComponent(project.id));
        setChoices({...result,project:project.id});
        open(k);
        modal.current?.showModal();
      });
      return;
    }
    open(k);
    modal.current?.showModal();
  }
  const err = error && <p role="alert">{error}</p>;
  if (!db)
    return (
      <div className="fh-erp">
        <article>
          <h2>Business ERP</h2>
          {err}
          <Button disabled={busy} onClick={() => run(() => read())}>
            {busy ? "Connecting…" : "Retry connection"}
          </Button>
        </article>
      </div>
    );
  const v = db.views,
    money = (n: number, c = db.currency) =>
      new Intl.NumberFormat("en-MT", {
        style: "currency",
        currency: c,
        maximumFractionDigits: 2,
      }).format(n);
  const rows = (v[view] || []).filter((r) =>
    Object.values(r).some((val) =>
      display(val).toLowerCase().includes(query.toLowerCase()),
    ),
  );
  if (sort)
    rows.sort((a, b) => {
      const k = sort.replace(/^-/, "");
      return (
        (sort.startsWith("-") ? -1 : 1) *
        display(a[k]).localeCompare(display(b[k]), "en", { numeric: true })
      );
    });
  const columns = Object.keys(v[view]?.[0] || {}).filter(
    (k) => k !== "id" && k !== "worker_ref" && k !== "write_date",
  );
  const cols = columns.filter((k) => !hidden.includes(k));
  const leads = v.pipeline || [];
  const total = (list: Row[]) =>
    list.reduce((sum, r) => sum + Number(r.expected_revenue || 0), 0);
  const editPage=editPages[view as keyof typeof editPages];
  function choose(key: string, title: string, list: Row[], optional = false) {
    return (
      <label>
        {title}
        <select
          name={key}
          required={!optional}
          defaultValue=""
          onChange={(e) => {
            if (key === "partner") setPartner(e.target.value);
            if (key === "product" && (form === "orders" || form === "bills"))
              setPrice("");
            else if (key === "product")
              setPrice(
                String(
                  list.find((r) => r.id === Number(e.target.value))
                    ?.list_price ?? "",
                ),
              );
          }}
        >
          <option value="">
            {optional
              ? "None"
              : list.length
                ? "Select " + title.toLowerCase()
                : "Create a " + title.toLowerCase() + " first"}
          </option>
          {list.map((r) => (
            <option key={r.id} value={r.id}>
              {display(r.name || r.display_name || r.title || r.subject)}
            </option>
          ))}
        </select>
      </label>
    );
  }
  const reviewable = (view === "orders" && db.purchase_manager) ||
    (view === "manufacturing" && db.production_manager);
  const canAct = reviewable || (view === "quotes" && db.sales_manager);
  function reviewOrder(r: Row) {
    run(async () => {
      const selection = { register: view, id: r.id };
      const review = await api("review_order", selection);
      if (!confirm(review.summary + "\n\nConfirm this order?")) return;
      const result = await api("approve_order", {
        ...selection, confirmed: true, digest: review.digest,
      });
      await read();
      notify(result.state === "to approve" ? "Submitted for approval" : "Order confirmed");
    });
  }
  function transition(r: Row) {
    if (!db) return;
    const convert = r.state === "sale";
    const title = convert
      ? "Create a draft invoice from"
      : "Confirm the sales order for";
    if (
      !confirm(
        title +
          " " +
          display(r.name) +
          " · " +
          display(r.partner_id) +
          " · " +
          money(Number(r.amount_total), display(r.currency_id)) +
          "?",
      )
    )
      return;
    run(async () => {
      await api(
        convert ? "invoice_order" : "confirm_quote",
        { id: r.id, version: r.write_date, confirmed: true },
        db.company,
      );
      await read();
      if (convert) go("invoices");
      notify(convert ? "Draft invoice created" : "Order confirmed");
    });
  }
  function move(id: number, stage: number) {
    if (!db) return;
    if (
      db.stages.find((s) => s.id === stage)?.is_won &&
      !confirm("Mark this opportunity as won?")
    )
      return;
    run(async () => {
      await api("move", { id, stage }, db.company);
      await read();
    });
  }
  const links = Object.keys(names).filter(
    (k) => (k === "postings" && db.native && !db.personal) || k === "calendar" || v[k],
  );
  const searchResults = links.filter(k=>!k.startsWith("archive_"))
    .flatMap((k) =>
      (v[k] || [])
        .filter(
          (r) =>
            search &&
            Object.values(r).some((x) =>
              display(x).toLowerCase().includes(search.toLowerCase()),
            ),
        )
        .map((r) => ({ k, r })),
    )
    .slice(0, 20);
  return (
    <div className={dark ? "fh-erp night" : "fh-erp"}>
      <div>
        <header>
          <Button onClick={()=>navigate("dashboard")}><LayoutDashboard size={16}/> Dashboard</Button>
          <select
            aria-label="ERP module"
            value={view}
            onChange={(e) => go(e.target.value)}
          >
            {Object.entries(sections).map(([group, items]) => (
              <optgroup key={group} label={group}>
                {items
                  .filter(([key]) => links.includes(key))
                  .map(([key, , label]) => (
                    <option value={key} key={key}>
                      {label}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
          <span>{db.companies[0]?.name}</span>
          <button
            className="find"
            aria-label="Search ERP"
            onClick={() => {
              find("");
              palette.current?.showModal();
            }}
          >
            <Search size={16} />
            <span>Search ERP</span>
          </button>
          <button
            aria-label="Refresh"
            disabled={busy}
            onClick={() => run(() => read())}
          >
            <RefreshCw size={17} className={busy ? "animate-spin" : ""} />
          </button>
          <button
            aria-label="Toggle theme"
            onClick={() => {
              theme(!dark);
              localStorage.fieldHubErpTheme = dark ? "day" : "night";
            }}
          >
            {dark ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <b className="avatar" title={db.user}>
            {db.user.slice(0, 1)}
          </b>
        </header>
        <article>
          <div className="line">
            <div>
              <small>
                {db.companies.find((c) => c.id === db.company)?.name} /{" "}
                {db.currency}
              </small>
              <h1>{names[view]}</h1>
            </div>
            {              create[view] &&
              (db.writable.includes(view) || (view==="timesheets" && !db.personal)) && (
                <Button disabled={busy} onClick={() => start(view)}>
                  <Plus />
                  {view === "projects"
                    ? "Link FieldHub project"
                    : "New " + create[view]}
                </Button>
              )}
          </div>
          {editPage && <Button onClick={()=>navigate(editPage)}>Manage in FieldHub</Button>}
          {view.startsWith("archive_") && <p role="note">Linked records for reference only. Excluded from dashboard totals and search.</p>}
          {view==="pipeline" && <details><summary>Sales analysis and quick actions</summary>
              <div className="grid2">
                {v.pipeline && (
                  <section className="panel">
                    <div className="line">
                      <h2>Pipeline by stage</h2>
                      <button
                        onClick={() => go("pipeline")}
                        aria-label="View pipeline"
                      >
                        <ChevronRight />
                      </button>
                    </div>
                    {db.stages.map((s) => {
                      const list = leads.filter(
                        (r) => rel(r.stage_id) === s.id,
                      );
                      return (
                        <button
                          key={s.id}
                          className="bar"
                          onClick={() => go("pipeline", s.name)}
                        >
                          <span className="line">
                            {s.name} · {list.length}
                            <b>{money(total(list))}</b>
                          </span>
                          <i>
                            <em
                              style={{
                                width:
                                  (100 * total(list)) /
                                    Math.max(1, total(leads)) +
                                  "%",
                              }}
                            />
                          </i>
                        </button>
                      );
                    })}
                  </section>
                )}
                {v.quotes && (
                  <section className="panel">
                    <h2>Recent quotations</h2>
                    {!v.quotes.length && <p>No quotations yet.</p>}
                    {v.quotes.slice(0, 5).map((r) => (
                      <button
                        key={r.id}
                        className="recent"
                        onClick={() => go("quotes", display(r.name))}
                      >
                        <span>
                          {display(r.partner_id)}
                          <small>{display(r.name || r.display_name || r.title || r.subject)}</small>
                        </span>
                        <b>
                          {money(
                            Number(r.amount_total),
                            display(r.currency_id),
                          )}
                        </b>
                      </button>
                    ))}
                  </section>
                )}
              </div>
              <section className="panel">
                <h2>Quick actions</h2>
                <div className="tools">
                  {["customers", "pipeline", "products", "quotes", "projects"]
                    .filter((k) => db.writable.includes(k))
                    .map((k) => (
                      <button key={k} onClick={() => start(k)}>
                        <Plus size={16} />
                        {create[k]}
                      </button>
                    ))}
                </div>
              </section>
          </details>}
          {db.personal && (
            <p role="status">
              Private records only. Link your account to a company before
              entering shared business data.
            </p>
          )}
          {!modal.current?.open && err}
          {notice && <p role="status">{notice}</p>}
          {view === "postings" && db.native && !db.personal ? (
            <Postings refresh={()=>read()} />
          ) : view === "calendar" ? (
            <Calendar
              go={go}
              events={["tasks", "transfers", "pipeline"].flatMap((view) =>
                (v[view] || []).flatMap((r) => {
                  const val = display(r.date_deadline || r.scheduled_date);
                  if (!val) return [];
                  const day =
                    val.length === 10
                      ? val
                      : new Intl.DateTimeFormat("sv-SE", {
                          timeZone: "Europe/Malta",
                        }).format(new Date(val.replace(" ", "T") + "Z"));
                  return [
                    { day, title: display(r.name), id: view + r.id, view },
                  ];
                }),
              )}
            />
          ) : (
            <>
              <div className="tools">
                <input
                  type="search"
                  aria-label="Filter records"
                  placeholder="Filter records…"
                  value={query}
                  onChange={(e) => filter(e.target.value)}
                />
                {view === "pipeline" && (
                  <button onClick={() => setBoard(!board)}>
                    {board ? "Table" : "Board"}
                  </button>
                )}
                {view === "products" && db.warehouse_import && (
                  <button disabled={busy} onClick={() => run(async () => {
                    const result = await fieldHub.get<{ items: typeof stock }>("/api/warehouse");
                    setStock(result.items);
                    start("catalogue");
                  })}>Import warehouse products</button>
                )}
                {view === "customers" && db.writable.includes("customers") && (
                  <button
                    onClick={() => {
                      setPreview(undefined);
                      start("import");
                    }}
                  >
                    Import CSV
                  </button>
                )}
                {columns.length > 0 && (
                  <>
                    <details>
                      <summary>
                        Columns <ChevronDown size={14} />
                      </summary>
                      <div className="pop">
                        {columns.map((k) => (
                          <label key={k}>
                            <input
                              type="checkbox"
                              checked={!hidden.includes(k)}
                              disabled={cols.length === 1 && cols.includes(k)}
                              onChange={() =>
                                hide(
                                  hidden.includes(k)
                                    ? hidden.filter((x) => x !== k)
                                    : [...hidden, k],
                                )
                              }
                            />
                            {label(k)}
                          </label>
                        ))}
                      </div>
                    </details>
                    <button onClick={() => download(view, cols, rows)}>
                      <Download size={15} />
                      Filtered CSV
                    </button>
                    <button
                      onClick={() =>
                        run(async () => {
                          const result = await api(
                            "excel",
                            { view },
                            db.company,
                          );
                          const link = document.createElement("a");
                          link.download = view + ".xlsx";
                          link.href =
                            "data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64," +
                            result.file;
                          link.click();
                        })
                      }
                    >
                      Excel · latest 200
                    </button>
                  </>
                )}
              </div>
              {view === "pipeline" && board ? (
                <div className="board">
                  {db.stages.map((s) => {
                    const cards = rows.filter((r) => rel(r.stage_id) === s.id);
                    return (
                      <section
                        key={s.id}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => {
                          e.preventDefault();
                          const id = Number(
                            e.dataTransfer.getData("text/plain"),
                          );
                          if (!busy && leads.some((r) => r.id === id))
                            move(id, s.id);
                        }}
                      >
                        <h2>
                          {s.name} · {cards.length}
                        </h2>
                        <p>{money(total(cards))}</p>
                        {cards.map((r) => (
                          <div
                            draggable={!busy}
                            key={r.id}
                            className="panel"
                            onDragStart={(e) =>
                              e.dataTransfer.setData("text/plain", String(r.id))
                            }
                          >
                            <b>{display(r.name || r.display_name || r.title || r.subject)}</b>
                            <p>{display(r.partner_id)}</p>
                            <strong>{money(Number(r.expected_revenue))}</strong>
                            <p>{display(r.date_deadline)}</p>
                            <select
                              disabled={busy}
                              aria-label={"Stage for " + display(r.name)}
                              value={s.id}
                              onChange={(e) =>
                                move(r.id, Number(e.target.value))
                              }
                            >
                              {db.stages.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        ))}
                      </section>
                    );
                  })}
                </div>
              ) : rows.length ? (
                <div className="table">
                  <table>
                    <thead>
                      <tr>
                        {canAct && (
                          <th>Action</th>
                        )}
                        {cols.map((k) => (
                          <th key={k}>
                            <button
                              onClick={() => order(sort === k ? "-" + k : k)}
                            >
                              {label(k)}
                              {sort === k ? " ↑" : sort === "-" + k ? " ↓" : ""}
                            </button>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.id}>
                          {canAct && (
                            <td>
                              {reviewable ? (
                                r.state === "draft" || (view === "orders" && r.state === "sent") ?
                                  <button className="tag" disabled={busy} onClick={() => reviewOrder(r)}>
                                    Review order
                                  </button> : "—"
                              ) : r.state === "draft" ||
                              r.state === "sent" ||
                              (r.state === "sale" &&
                                r.invoice_status === "to invoice") ? (
                                <button
                                  className="tag"
                                  disabled={busy}
                                  onClick={() => transition(r)}
                                >
                                  {r.state === "sale"
                                    ? "Draft invoice"
                                    : "Confirm order"}
                                </button>
                              ) : (
                                "—"
                              )}
                            </td>
                          )}
                          {cols.map((k) => (
                            <td key={k}>
                              {k === "state" ? (
                                <span className="tag">
                                  {display(r[k]).replace(/^\d+_/, "")}
                                </span>
                              ) : [
                                  "amount_total",
                                  "amount_residual",
                                  "list_price",
                                  "expected_revenue",
                                  "total_amount",
                                ].includes(k) ? (
                                money(
                                  Number(r[k]),
                                  display(r.currency_id) || db.currency,
                                )
                              ) : (
                                display(r[k]) ||
                                (k === "name" ? "Draft #" + r.id : "—")
                              )}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="panel">
                  {query ? "No matching records." : "No records to display."}
                </p>
              )}
            </>
          )}
          <footer>
            Latest 200 accessible records per section · {db.currency} ·
            Europe/Malta
          </footer>
        </article>
      </div>
      <dialog ref={palette}>
        <div className="line">
          <h2>Search</h2>
          <button aria-label="Close" onClick={() => palette.current?.close()}>
            <X />
          </button>
        </div>
        <input
          autoFocus
          aria-label="Search"
          value={search}
          onChange={(e) => find(e.target.value)}
          placeholder="Find a page, customer or record"
        />
        {links
          .filter((k) => names[k].toLowerCase().includes(search.toLowerCase()))
          .map((k) => (
            <button className="recent" key={k} onClick={() => go(k)}>
              {names[k]}
              <ChevronRight size={14} />
            </button>
          ))}
        {searchResults.map(({ k, r }) => (
          <button
            key={k + r.id}
            className="recent"
            onClick={() => go(k, search)}
          >
            {display(r.name) ||
              display(r.partner_id) ||
              display(r.employee_id) ||
              "#" + r.id}
            <small>{names[k]}</small>
          </button>
        ))}
      </dialog>
      <dialog
        ref={modal}
        onClose={() => {
          open("");
          setError("");
        }}
      >
        {form === "catalogue" ? (
          <>
            {err}
            <WarehouseCatalogue items={stock} busy={busy} run={run}
              cancel={() => modal.current?.close()}
              preview={ids => api("warehouse_catalogue", {ids})}
              submit={async (ids,digest) => {
                const result = await api("warehouse_catalogue", {ids,digest,confirmed:true});
                modal.current?.close();
                await read();
                notify(result.created + " added · " + result.unchanged + " unchanged");
              }} />
          </>
        ) : form === "import" ? (
          <div>
            <div className="line">
              <h2>Import customers</h2>
              <button aria-label="Close" onClick={() => modal.current?.close()}>
                <X />
              </button>
            </div>
            <p>
              UTF-8 CSV with headers name,email,phone. Up to 100 new customers
              and 12 KB. Each email must be unique.
            </p>
            {err}
            <input
              aria-label="Customer CSV"
              type="file"
              accept=".csv"
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                setPreview(undefined);
                e.target.value = "";
                if (file)
                  run(async () => {
                    if (file.size > 12000)
                      throw Error("Use a smaller CSV file");
                    const csv = await file.text();
                    const result = await api(
                      "import_customers",
                      { csv },
                      db.company,
                    );
                    setPreview({ ...result, csv });
                  });
              }}
            />
            {preview && (
              <>
                {preview.preview.map((r) => (
                  <p key={r.email}>
                    {r.name} · {r.email} · {r.phone}
                  </p>
                ))}
                <Button
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      const result = await api(
                        "import_customers",
                        { csv: preview.csv, confirm: preview.token },
                        db.company,
                      );
                      modal.current?.close();
                      setPreview(undefined);
                      filter("");
                      await read();
                      notify(result.created + " customers imported");
                    })
                  }
                >
                  Add {preview.preview.length} customers
                </Button>
              </>
            )}
          </div>
        ) : (
          <form
            key={form+"-"+(choices?.project||"")}
            onSubmit={(e) => {
              e.preventDefault();
              const fields = new FormData(e.currentTarget);
              const data = Object.fromEntries(fields);
              const payload = form === "boms" ? {
                code: data.code, product: data.product, qty: data.qty,
                components: lines.map(i => ({
                  product: data["component" + i], qty: data["quantity" + i],
                })),
              } : data;
              run(async () => {
                if(form==="timesheets") {
                  if(!project || project.id!==choices?.project) throw Error("Project changed. Reopen the time entry.");
                  await fieldHub.post("/api/worker_time_allocations",{...data, project_id:project.id});
                } else await api(
                  form,
                  form === "projects" ? { ...data, ref: project?.id } : payload,
                  db.company,
                );
                modal.current?.close();
                go(form);
                await read();
                notify("Saved in " + names[form]);
              });
            }}
          >
            <div className="line">
              <h2>
                {form === "projects"
                  ? "Link FieldHub project"
                  : "New " + create[form]}
              </h2>
              <button
                type="button"
                aria-label="Close"
                onClick={() => modal.current?.close()}
              >
                <X />
              </button>
            </div>
            {err}
            {form==="timesheets" && <>
              <p>{project?.name || "Select a FieldHub project first."}</p>
              <label>Employee<select name="worker_id" required defaultValue="">
                <option value="">Select employee</option>
                {choices?.people.map(r=><option key={r.id} value={r.id}>
                  {[r.name,r.employee_id,r.trade].filter(Boolean).join(" · ")}
                </option>)}
              </select></label>
              {choices?.people.length===0 && <p role="status">No employees available for this project. Check Employees and Assignments.</p>}
              <label>Project task<select name="task_id" defaultValue="">
                <option value="">General project time</option>
                {choices?.tasks.map(t=><option key={t.id} value={t.id}>
                  {[t.wbs_code,t.title,t.package].filter(Boolean).join(" · ")}
                </option>)}
              </select></label>
              <label>Work date<input type="date" name="work_date" required/></label>
              <label>Hours<input type="number" step=".01" min=".01" max="24" name="hours" required/></label>
              <label>Notes<input name="notes" maxLength={240}/></label>
            </>}
            {form === "projects" && (
              <p>{project?.name || "Select a FieldHub project first."}</p>
            )}
            {["customers", "vendors", "products", "pipeline", "equipment",
              "maintenance", "departments", "jobs", "centres", "surveys"].includes(
              form,
            ) && (
              <label>
                Name
                <input name="name" required maxLength={160} />
              </label>
            )}
            {["customers", "vendors"].includes(form) && (
              <>
                <label>
                  Email
                  <input type="email" name="email" />
                </label>
                <label>
                  Phone
                  <input name="phone" />
                </label>
              </>
            )}
            {["pipeline", "quotes", "invoices", "projects"].includes(form) &&
              choose("partner", "Customer", v.customers || [])}
            {["orders", "bills"].includes(form) &&
              choose("partner", "Vendor", v.vendors || [])}
            {form === "equipment" && (
              <label>Serial number<input name="serial" maxLength={160} /></label>
            )}
            {form === "maintenance" && choose("equipment", "Equipment", v.equipment || [])}
            {form==="jobs" &&
              choose("department", "Department", v.departments || [], true)}
            {["centres", "boms"].includes(form) && (
              <label>Reference<input name="code" required maxLength={160} /></label>
            )}
            {["boms", "manufacturing"].includes(form) && (
              <>
                {choose("product", "Finished product", (v.products || []).filter(r => r.is_storable))}
                <label>Output quantity<input name="qty" type="number" step=".01" min=".01" required /></label>
                {form === "manufacturing" ? (
                  <>
                    {choose("bom", "Bill of materials", (v.boms || []).filter(r => r.type === "normal"))}
                    <p>Saving creates a draft. Stock stays unchanged until production is processed.</p>
                  </>
                ) : (
                  <>
                    {lines.map((i, index) => (
                      <fieldset key={i}>
                        <legend>Component {index + 1}</legend>
                        {choose("component" + i, "Material", (v.products || []).filter(r => r.is_storable))}
                        <label>Quantity<input name={"quantity" + i} type="number" step=".01" min=".01" required /></label>
                        {lines.length > 1 && <button type="button" onClick={() => setLines(lines.filter(n => n !== i))}>Remove component</button>}
                      </fieldset>
                    ))}
                    <button type="button" disabled={lines.length >= 100}
                      onClick={() => setLines([...lines, Math.max(...lines) + 1])}>Add component</button>
                  </>
                )}
              </>
            )}
            {["quotes","orders","invoices","bills","manufacturing","maintenance","surveys","pipeline"].includes(form) && (
              <label>
                {form === "bills" ? "Supplier invoice reference" : "Reference for a distinct entry"}
                <input name="reference" maxLength={160} />
                <small>Reuse the same reference on retries. Use a different one only for a separate transaction.</small>
              </label>
            )}
            {form === "products" && (
              <>
                <label>
                  Type
                  <select name="kind">
                    <option value="service">Service</option>
                    <option value="goods">Goods</option>
                  </select>
                </label>
                <label>
                  Sales price
                  <input
                    type="number"
                    step=".01"
                    min="0"
                    required
                    name="price"
                  />
                </label>
              </>
            )}
            {form === "pipeline" && (
              <label>
                Expected value
                <input
                  required
                  type="number"
                  name="amount"
                  step=".01"
                  min="0"
                />
              </label>
            )}
            {form==="pipeline" && (
              <label>
                Due date
                <input name="due" type="date" />
              </label>
            )}
            {form === "quotes" && (
              <div key={partner}>
                {choose(
                  "lead",
                  "Opportunity",
                  (v.pipeline || []).filter(
                    (r) => rel(r.partner_id) === Number(partner),
                  ),
                  true,
                )}
              </div>
            )}
            {["quotes", "orders", "invoices", "bills"].includes(form) && (
              <>
                {choose("product", "Product", v.products || [])}
                <label>
                  Quantity
                  <input
                    name="qty"
                    type="number"
                    required
                    min=".001"
                    step=".001"
                    defaultValue="1"
                  />
                </label>
                <label>
                  Unit price
                  <input
                    name="price"
                    value={price}
                    onChange={(e) => setPrice(e.target.value)}
                    type="number"
                    required
                    min="0"
                    step=".01"
                  />
                </label>
                {db.native && (
                  <label>
                    VAT rate (%)
                    <input
                      type="number"
                      name="vat"
                      min="0"
                      max="100"
                      step="0.01"
                      required
                      placeholder="Enter applicable rate"
                    />
                  </label>
                )}
                <p>
                  Creates a draft only. Check currency and taxes before
                  approval.
                </p>
              </>
            )}
            <Button disabled={busy || (["projects","timesheets"].includes(form) && !project)}>
              <Check />
              Save
            </Button>
          </form>
        )}
      </dialog>
    </div>
  );
}
