"use client";
import { useState } from "react";
import { ChevronRight, ChevronLeft } from "lucide-react";
type Event = { day: string; title: string; id: string; view: string };
export function Calendar({
  events,
  go,
  description = "Opportunity close dates, task deadlines and scheduled transfers",
}: {
  events: Event[];
  description?: string;
  go: (page: string, query: string) => void;
}) {
  const today = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Malta",
  }).format(new Date());
  const [month, change] = useState(today.slice(0, 7)),
    [timeline, toggle] = useState(false);
  const first = new Date(month + "-01T00:00:00Z");
  const delta = (first.getUTCDay() + 6) % 7;
  const list = events
    .filter((e) => e.day.startsWith(month))
    .sort((a, b) => a.day.localeCompare(b.day));
  const day = (i: number) =>
    new Date(first.valueOf() + 86400000 * i).toISOString().slice(0, 10);
  const move = (n: number) => {
    first.setUTCMonth(first.getUTCMonth() + n);
    change(first.toISOString().slice(0, 7));
  };
  const event = (e: Event) => (
    <button key={e.id} onClick={() => go(e.view, e.title)}>
      <span>{e.view}</span>
      {e.title}
    </button>
  );
  return (
    <section className="panel">
      <div className="line">
        <h2>
          {first.toLocaleDateString("en-MT", {
            month: "long",
            year: "numeric",
            timeZone: "UTC",
          })}
        </h2>
        <div className="tools">
          <button onClick={() => move(-1)} aria-label="Previous month">
            <ChevronLeft size={16} />
          </button>
          <button onClick={() => change(today.slice(0, 7))}>Today</button>
          <button onClick={() => move(1)} aria-label="Next month">
            <ChevronRight size={16} />
          </button>
          <button onClick={() => toggle(!timeline)}>
            {timeline ? "Month" : "Timeline"}
          </button>
        </div>
      </div>
      <p>
        {list.length} dated records · {description}
      </p>
      {timeline ? (
        <div className="timeline">
          {list.map((e) => (
            <div key={e.id}>
              <time>{e.day}</time>
              {event(e)}
            </div>
          ))}
        </div>
      ) : (
        <div className="calendar-scroll">
          <div className="calendar">
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
              <small key={d}>{d}</small>
            ))}
            {Array.from({ length: 42 }, (_, i) => day(i - delta)).map((d) => (
              <section key={d} className={d.startsWith(month) ? "" : "outside"}>
                <time className={d === today ? "tag" : ""}>
                  {Number(d.slice(-2))}
                </time>
                {list.filter((e) => e.day === d).map(event)}
              </section>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
