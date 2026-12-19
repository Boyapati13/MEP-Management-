import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Download, Ruler, Undo2 } from 'lucide-react';
import { api } from '../api';
import { measureTakeoff, type TakeoffKind, type TakeoffPoint, type TakeoffScale } from '../utils/takeoffGeometry';

type Drawing = {
  id: string;
  name: string;
  revision?: string;
  attachment_data: string;
  attachment_name?: string;
};
type PageScale = TakeoffScale & { scale_key: string; points: TakeoffPoint[]; reference_metres: number };
type Measurement = {
  id: string; page: number; label: string; kind: TakeoffKind; points: TakeoffPoint[];
  quantity: number; unit: string; boq_item_id: string | null;
};
type TakeoffPage = {
  revision: string; page: number; scale: PageScale | null; measurements: Measurement[]; can_export_to_boq: boolean;
};
type Tool = TakeoffKind | 'calibrate';

const controls = 'rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-40';
const colors: Record<TakeoffKind, string> = { length: '#0284c7', area: '#047857', count: '#b45309' };
const errorText = (error: unknown) => error instanceof Error ? error.message : 'The takeoff could not be saved.';
const quantityText = (quantity: number) => quantity.toLocaleString(undefined, { maximumFractionDigits: 3 });

function coordinates(points: TakeoffPoint[]) {
  return points.map(({ x, y }) => `${x * 1000},${y * 1000}`).join(' ');
}

function Marks({ points, kind, color }: { points: TakeoffPoint[]; kind: Tool; color: string }) {
  return <>
    {kind === 'area' && points.length >= 3
      ? <polygon points={coordinates(points)} fill={color} fillOpacity={0.14} stroke={color} strokeWidth={2} vectorEffect="non-scaling-stroke" />
      : kind !== 'count' && <polyline points={coordinates(points)} fill="none" stroke={color} strokeWidth={2} vectorEffect="non-scaling-stroke" />}
    {points.map(({ x, y }, index) => <circle key={index} cx={x * 1000} cy={y * 1000} r={4}
      fill={color} stroke="#fff" strokeWidth={1} vectorEffect="non-scaling-stroke" />)}
  </>;
}

function downloadMeasurements(drawing: Drawing, measurements: Measurement[]) {
  const csvEscape = (value: string | number) => {
    const string = String(value);
    const safe = typeof value === 'string' && /^[\s]*[=+@\-]/.test(string) ? "'" + string : string;
    return '"' + safe.replace(/"/g, '""') + '"';
  };
  const rows = [
    ['Drawing', 'Revision', 'Page', 'Measurement', 'Type', 'Quantity', 'Unit', 'BOQ item ID'],
    ...measurements.map((row) => [drawing.name, drawing.revision ?? '', row.page, row.label, row.kind, row.quantity, row.unit, row.boq_item_id ?? '']),
  ];
  const url = URL.createObjectURL(new Blob(['\uFEFF', rows.map((row) => row.map(csvEscape).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `takeoff-${drawing.name.replace(/[^\w-]+/g, '-')}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function DrawingTakeoff({ drawing, onClose }: { drawing: Drawing; onClose: () => void }) {
  const isPdf = /^data:application\/pdf/i.test(drawing.attachment_data)
    || /\.pdf(?:[?#]|$)/i.test(drawing.attachment_data) || /\.pdf$/i.test(drawing.attachment_name ?? '');
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState(1);
  const [aspect, setAspect] = useState<number | null>(null);
  const [pageError, setPageError] = useState('');
  const [data, setData] = useState<TakeoffPage | null>(null);
  const [tool, setTool] = useState<Tool>('calibrate');
  const [points, setPoints] = useState<TakeoffPoint[]>([]);
  const [label, setLabel] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [selectedPoint, setSelectedPoint] = useState<number | null>(null);
  const [metres, setMetres] = useState('');
  const [referenceUnit, setReferenceUnit] = useState<'m' | 'mm' | 'ft' | 'in'>('m');
  const [zoom, setZoom] = useState(1);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const canvas = useRef<HTMLCanvasElement>(null);
  const pdfFile = useRef<any>(null);
  const [pdfReady, setPdfReady] = useState(false);
  const path = `/api/documents/${encodeURIComponent(drawing.id)}/takeoff`;

  useEffect(() => {
    if (!isPdf) return;
    let active = true;
    let task: any;
    async function open() {
      try {
        const base = new URL(import.meta.env.BASE_URL, window.location.href);
        const moduleUrl = new URL('vendor/pdfjs/pdf.min.mjs', base).href;
        const pdf = await import(/* @vite-ignore */ moduleUrl);
        pdf.GlobalWorkerOptions.workerSrc = new URL('vendor/pdfjs/pdf.worker.min.mjs', base).href;
        if (!active) return;
        task = pdf.getDocument({ url: drawing.attachment_data.split('#')[0], isEvalSupported: false });
        const file = await task.promise;
        if (!active) return;
        pdfFile.current = file;
        setPageCount(file.numPages);
        setPdfReady(true);
      } catch {
        if (active) setPageError('Could not render this PDF. Open the original drawing to verify the file.');
      }
    }
    void open();
    return () => {
      active = false;
      if (task) void task.destroy().catch(() => undefined);
      pdfFile.current = null;
    };
  }, [drawing.attachment_data, isPdf]);

  useEffect(() => {
    if (!pdfReady || !canvas.current) return;
    let active = true;
    let render: any;
    const target = canvas.current;
    setAspect(null);
    async function draw() {
      try {
        const sheet = await pdfFile.current.getPage(page);
        if (!active) return;
        const size = sheet.getViewport({ scale: 1 });
        const viewport = sheet.getViewport({ scale: Math.min(2, 2200 / Math.max(size.width, size.height)) });
        const context = target.getContext('2d');
        if (!context) throw new Error('Canvas unavailable');
        target.width = Math.ceil(viewport.width);
        target.height = Math.ceil(viewport.height);
        render = sheet.render({ canvasContext: context, viewport });
        await render.promise;
        if (active) setAspect(viewport.width / viewport.height);
      } catch {
        if (active) setPageError('Could not render this drawing page.');
      }
    }
    void draw();
    return () => {
      active = false;
      render?.cancel();
    };
  }, [page, pdfReady]);

  useEffect(() => {
    let active = true;
    setData(null);
    api.get<TakeoffPage>(`${path}?page=${page}`).then((result) => {
      if (active) setData(result);
    }).catch((failure) => {
      if (active) setError(errorText(failure));
    });
    return () => { active = false; };
  }, [page, path]);

  function clearDraft() {
    setPoints([]);
    setLabel('');
    setEditing(null);
    setSelectedPoint(null);
  }

  function navigate(next: number) {
    clearDraft();
    setError('');
    setMessage('');
    setPageError('');
    setPage(next);
  }

  function addPoint(event: MouseEvent<SVGSVGElement>) {
    if (!aspect || !data || busy) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
    const y = Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height));
    if (selectedPoint !== null) {
      setPoints((previous) => previous.map((point, index) => index === selectedPoint ? { x, y } : point));
      setSelectedPoint(null);
      return;
    }
    setPoints((previous) => tool === 'calibrate' && previous.length === 2 ? [{ x, y }] :
      previous.length < 120 ? [...previous, { x, y }] : previous);
  }

  async function save() {
    if (!data || !aspect) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (tool === 'calibrate') {
        const metresPerUnit = { m: 1, mm: 0.001, ft: 0.3048, in: 0.0254 };
        await api.put<PageScale>(`${path}/scale`, {
          revision: data.revision, page, points, aspect_ratio: aspect, reference_metres: Number(metres) * metresPerUnit[referenceUnit],
        });
        setData(await api.get<TakeoffPage>(`${path}?page=${page}`));
        setTool('length');
        setMessage('Page scale saved.');
      } else {
        const draft = {
          revision: data.revision, page, points, kind: tool, label, scale_key: data.scale?.scale_key,
        };
        const row = editing
          ? await api.put<Measurement>(`${path}/measurements/${encodeURIComponent(editing)}`, draft)
          : await api.post<Measurement>(`${path}/measurements`, draft);
        setData({ ...data, measurements: editing
          ? data.measurements.map((item) => item.id === row.id ? row : item)
          : [...data.measurements, row] });
        setMessage('Measurement saved.');
      }
      clearDraft();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  function undoPoint() {
    setSelectedPoint(null);
    setPoints((previous) => previous.slice(0, -1));
  }

  function keyboard(event: KeyboardEvent<HTMLDivElement>) {
    if (busy || (event.target instanceof HTMLElement && event.target.matches('input, select, textarea'))) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && points.length) {
      event.preventDefault();
      undoPoint();
    }
    if (event.key === 'Escape' && (points.length || editing)) {
      event.preventDefault();
      clearDraft();
    }
  }

  function edit(row: Measurement) {
    setTool(row.kind);
    setPoints(row.points);
    setLabel(row.label);
    setEditing(row.id);
    setSelectedPoint(null);
    setError('');
    setMessage('');
  }

  async function changeMeasurement(row: Measurement, action: 'delete' | 'boq') {
    if (!data) return;
    setBusy(true);
    setError('');
    setMessage('');
    const resource = `${path}/measurements/${encodeURIComponent(row.id)}`;
    try {
      if (action === 'delete') {
        await api.delete(resource, { revision: data.revision });
        setData({ ...data, measurements: data.measurements.filter((item) => item.id !== row.id) });
      } else {
        const result = await api.post<{ boq_item_id: string }>(resource + '/boq', { revision: data.revision });
        setData({ ...data, measurements: data.measurements.map((item) =>
          item.id === row.id ? { ...item, boq_item_id: result.boq_item_id } : item) });
        setMessage('Measured quantity added to the BOQ. Enter the rate in BOQ & Costs.');
      }
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  let preview: ReturnType<typeof measureTakeoff> | null = null;
  if (tool !== 'calibrate' && points.length) {
    try { preview = measureTakeoff(tool, points, data?.scale ?? null); } catch { /* Wait for valid input. */ }
  }
  const currentMeasurements = data?.measurements.filter((item) => item.page === page) ?? [];
  const canSave = Boolean(data && aspect && !busy && (tool === 'calibrate'
    ? points.length === 2 && Number(metres) > 0
    : preview && label.trim()));
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="drawing-takeoff-title" onKeyDown={keyboard}
      className="fixed inset-0 z-50 flex flex-col overflow-y-auto bg-slate-50 text-slate-900">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <button type="button" className={controls} onClick={onClose} disabled={busy} aria-label="Return to drawing">
            <ArrowLeft size={17} />
          </button>
          <div className="min-w-0">
            <h2 id="drawing-takeoff-title" className="text-lg font-semibold">Drawing takeoff</h2>
            <p className="truncate text-sm text-slate-600">{drawing.name}{drawing.revision ? ` · ${drawing.revision}` : ''}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={controls} aria-label="Previous page" disabled={busy || page <= 1} onClick={() => navigate(page - 1)}><ChevronLeft size={16} /></button>
          <span className="text-sm tabular-nums">Page {page} of {pageCount}</span>
          <button type="button" className={controls} aria-label="Next page" disabled={busy || page >= pageCount} onClick={() => navigate(page + 1)}><ChevronRight size={16} /></button>
          <label className="ml-1 text-sm">Zoom <select value={zoom} onChange={(event) => setZoom(Number(event.target.value))} className={controls}>
            {[1, 1.5, 2, 3].map((value) => <option key={value} value={value}>{value * 100}%</option>)}
          </select></label>
        </div>
      </header>

      <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section aria-label="Drawing sheet" className="min-h-72 overflow-auto bg-slate-200 p-3 sm:p-5">
          {pageError && <p role="alert" className="rounded-lg bg-white p-3 text-sm text-red-700">{pageError}</p>}
          <div className="relative mx-auto bg-white shadow-sm" style={{ width: `${zoom * 100}%` }}>
            {isPdf ? <canvas ref={canvas} className="block h-auto w-full" /> : <img src={drawing.attachment_data} alt={drawing.name}
              className="block h-auto w-full" draggable={false}
              onError={() => setPageError('This drawing could not be opened as an image.')}
              onLoad={(event) => setAspect(event.currentTarget.naturalWidth / event.currentTarget.naturalHeight)} />}
            {aspect && <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" onClick={addPoint}
              aria-label="Drawing measurement overlay" className="absolute inset-0 h-full w-full cursor-crosshair touch-manipulation">
              {data?.scale && <Marks points={data.scale.points} kind="calibrate" color="#7c3aed" />}
              {currentMeasurements.filter((row) => row.id !== editing)
                .map((row) => <Marks key={row.id} points={row.points} kind={row.kind} color={colors[row.kind]} />)}
              <Marks points={points} kind={tool} color={tool === 'calibrate' ? '#7c3aed' : colors[tool]} />
              {selectedPoint !== null && points[selectedPoint] && (
                <circle cx={points[selectedPoint].x * 1000} cy={points[selectedPoint].y * 1000} r={9} fill="none"
                  stroke="#7c3aed" strokeWidth={2} vectorEffect="non-scaling-stroke" />
              )}
            </svg>}
          </div>
        </section>

        <aside className="space-y-4 overflow-auto border-t border-slate-200 bg-white p-4 lg:border-l lg:border-t-0">
          <div className="flex items-start gap-2 text-sm text-slate-700">
            <Ruler size={18} className="mt-0.5 shrink-0 text-violet-700" />
            <span>{data?.scale ? `Calibrated using a ${quantityText(data.scale.reference_metres)} m reference.` :
              'Set the page scale with two points a known distance apart.'}</span>
          </div>
          <p className="text-sm text-slate-600">
            {tool === 'calibrate' ? 'Click two points with a known distance.' :
              tool === 'area' ? 'Click perimeter points in order.' :
              tool === 'length' ? 'Click the start and each turn along the run.' : 'Click once for each item to count.'}
          </p>
          {!data && !error && <p role="status" className="text-sm text-slate-600">Loading takeoff…</p>}
          {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-800">{error}</p>}
          {message && <p role="status" className="text-sm text-emerald-800">{message}</p>}
          <label className="block text-sm font-medium">Tool
            <select className={`${controls} mt-1 w-full`} value={tool} disabled={busy || Boolean(editing)} onChange={(event) => {
              setTool(event.target.value as Tool); clearDraft(); setError(''); setMessage('');
            }}>
              <option value="calibrate">Set scale</option><option value="length">Length</option>
              <option value="area">Area</option><option value="count">Count</option>
            </select>
          </label>
          {tool === 'calibrate' ? <div className="flex items-end gap-2">
            <label className="min-w-0 flex-1 text-sm font-medium">Reference distance
              <input type="number" min="0.001" step="any" value={metres} onChange={(event) => setMetres(event.target.value)}
                className={`${controls} mt-1 w-full`} disabled={busy} />
            </label>
            <label className="text-sm font-medium">Unit
              <select value={referenceUnit} onChange={(event) => setReferenceUnit(event.target.value as typeof referenceUnit)}
                className={`${controls} mt-1 block`} disabled={busy}>
                <option value="m">m</option><option value="mm">mm</option><option value="ft">ft</option><option value="in">in</option>
              </select>
            </label>
          </div> : <label className="block text-sm font-medium">Measurement name
            <input maxLength={180} value={label} onChange={(event) => setLabel(event.target.value)}
              className={`${controls} mt-1 w-full`} disabled={busy} />
          </label>}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" aria-label="Undo last point" className={controls} disabled={!points.length || busy}
              onClick={undoPoint}><Undo2 size={15} /></button>
            <span className="flex-1 text-sm tabular-nums">{preview ? `${quantityText(preview.quantity)} ${preview.unit}` : `${points.length} points`}</span>
            <button type="button" className="rounded-lg bg-blue-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-40"
              onClick={() => void save()} disabled={!canSave}>{tool === 'calibrate' ? 'Save scale' : 'Save measurement'}</button>
          </div>
          {editing && <div className="space-y-2 rounded-lg border border-violet-200 p-2.5">
            <p className="text-sm">Select a point, then click its new position on the drawing.</p>
            <div className="flex flex-wrap gap-1">
              {points.map((_, index) => <button key={index} type="button" aria-label={`Select point ${index + 1}`}
                aria-pressed={selectedPoint === index} disabled={busy} onClick={() => setSelectedPoint(index)}
                className={`${controls} aria-pressed:border-violet-600 aria-pressed:bg-violet-50`}>
                {index + 1}
              </button>)}
            </div>
            <div className="flex gap-2">
              <button type="button" className={controls} disabled={busy || selectedPoint === null} onClick={() => {
                setPoints((previous) => previous.filter((_, index) => index !== selectedPoint));
                setSelectedPoint(null);
              }}>Remove point</button>
              <button type="button" className={controls} disabled={busy} onClick={clearDraft}>Cancel edit</button>
            </div>
          </div>}
          <div className="flex items-center justify-between gap-2 border-t border-slate-200 pt-3">
            <h3 className="text-sm font-semibold">Page measurements</h3>
            <button type="button" className={controls} disabled={!data?.measurements.length} onClick={() => data && downloadMeasurements(drawing, data.measurements)}>
              <Download size={15} className="mr-1 inline" /> CSV
            </button>
          </div>
          <ul className="space-y-2">
            {currentMeasurements.map((row) => <li key={row.id} className="rounded-lg border border-slate-200 p-2.5">
              <div className="flex justify-between gap-2 text-sm font-medium">
                <span className="min-w-0 break-words"><span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: colors[row.kind] }} />{row.label}</span>
                <span className="shrink-0 tabular-nums">{quantityText(row.quantity)} {row.unit}</span>
              </div>
              {row.boq_item_id ? <p className="mt-1 text-xs text-emerald-800">Linked to BOQ</p> :
                <div className="mt-2 flex gap-2">
                  {data?.can_export_to_boq && <button type="button" className={controls} disabled={busy || Boolean(editing)}
                    onClick={() => void changeMeasurement(row, 'boq')}>Add to BOQ</button>}
                  <button type="button" className={controls} disabled={busy || Boolean(editing)} onClick={() => edit(row)}>Edit</button>
                  <button type="button" className={controls} disabled={busy || Boolean(editing)} onClick={() => void changeMeasurement(row, 'delete')}>Remove</button>
                </div>}
            </li>)}
          </ul>
        </aside>
      </div>
    </div>
  );
}
