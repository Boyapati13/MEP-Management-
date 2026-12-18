import React, { useState } from "react";

type Item = { id: string; sku: string; material: string; unit: string };
type Preview = { items: Item[]; digest: string };

export function WarehouseCatalogue({ items, busy, run, cancel, submit, preview }: {
  items: Item[];
  busy: boolean;
  run: (task: () => Promise<void>) => Promise<void>;
  cancel: () => void;
  submit: (ids: string[], digest: string) => Promise<void>;
  preview: (ids: string[]) => Promise<Preview>;
}) {
  const [query, search] = useState("");
  const [selection, select] = useState<string[]>([]);
  const [review, show] = useState<Preview>();
  const visible = items.filter(item =>
    (item.sku + " " + item.material).toLowerCase().includes(query.trim().toLowerCase()));
  return <section>
    <h2>Warehouse products</h2>
    <p>Copy product names, SKUs and units only. Stock and costs stay in FieldHub.
      Set sales prices before quoting. Existing links remain unchanged.</p>
    {!review && <>
      <input type="search" aria-label="Find warehouse product" value={query}
        onChange={e => search(e.target.value)} />
      <button disabled={busy} onClick={() => select(visible.slice(0,100).map(i => i.id))}>
        Select first {Math.min(visible.length,100)} matches
      </button>
      <button disabled={busy} onClick={() => select([])}>Clear</button>
    </>}
    <div style={{maxHeight:"40vh", overflowY:"auto"}}>
      {(review?.items ?? visible).map(item =>
        <label key={item.id} style={{display:"flex", gap:"0.5rem", alignItems:"center"}}>
          {!review && <input type="checkbox" style={{width:"auto"}}
            disabled={busy || (selection.length >= 100 && !selection.includes(item.id))}
            checked={selection.includes(item.id)}
            onChange={e => select(e.target.checked ? [...selection, item.id] : selection.filter(id => id !== item.id))} />}
          {item.sku} · {item.material} ({item.unit})
        </label>)}
      {!review && !visible.length && <p>No matching warehouse products.</p>}
    </div>
    <div className="tools">
      <button disabled={busy} onClick={cancel}>Cancel</button>
      {review && <button disabled={busy} onClick={() => show(undefined)}>Edit selection</button>}
      <button data-slot="button" disabled={busy || !selection.length}
        onClick={() => run(async () => {
          if (review) await submit(selection,review.digest);
          else show(await preview(selection));
        })}>{review ? "Confirm import" : "Review selection"} ({selection.length})</button>
    </div>
  </section>;
}
