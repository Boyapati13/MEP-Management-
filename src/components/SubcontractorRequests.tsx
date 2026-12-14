import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';

interface Query {
  id: string;
  number: string;
  type: string;
  title: string;
  status: string;
  question_text: string;
  official_response?: string;
}

export function SubcontractorRequests({ projectId, commercial }: { projectId: string; commercial: boolean }) {
  const [rows, setRows] = useState<Query[]>([]);
  const [revision, refresh] = useState(0);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const type = commercial ? 'Commercial' : 'Technical';

  useEffect(() => {
    if (!projectId) return;
    let active = true;
    setState('loading');
    api.get<Query[]>('/api/clarifications?project_id=' + encodeURIComponent(projectId)).then(records => {
      if (!active) return;
      setRows(records.filter(row => row.type === type));
      setState('ready');
    }).catch(() => { if (active) setState('error'); });
    return () => { active = false; };
  }, [projectId, type, revision]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const values = new FormData(event.currentTarget);
    const title = String(values.get('title') || '').trim();
    const question_text = String(values.get('details') || '').trim();
    setFailed(false);
    if (!title || !question_text) { setFailed(true); return; }
    setSaving(true);
    try {
      await api.post('/api/clarifications', { project_id: projectId, type, title, question_text, cost_impact_flag: commercial });
      setOpen(false);
      refresh(v => v + 1);
    } catch { setFailed(true); }
    finally { setSaving(false); }
  }

  if (!projectId) return <p>Select a project.</p>;
  return <section className="space-y-4">
    <header className="flex items-center justify-between gap-2">
      <h2 className="text-xl font-bold">{commercial ? 'Change requests' : 'Technical queries'}</h2>
      {!open && <button className="rounded-lg bg-blue-700 px-4 py-2 text-white" onClick={() => { setOpen(true); setFailed(false); }}>
        {commercial ? 'New request' : 'New query'}
      </button>}
    </header>
    {open && <form className="space-y-3 rounded-xl border p-4" onSubmit={submit}>
      <label className="block">Subject<input className="block w-full rounded border p-2" required name="title" maxLength={200} /></label>
      <label className="block">Details<textarea className="block w-full rounded border p-2" required name="details" rows={4} /></label>
      {failed && <p role="alert">Couldn’t submit. Check both fields and retry.</p>}
      <button disabled={saving} className="rounded-lg bg-blue-700 px-4 py-2 text-white">{saving ? 'Submitting…' : 'Submit'}</button>
      <button type="button" className="ml-4" disabled={saving} onClick={() => setOpen(false)}>Cancel</button>
    </form>}
    {state === 'loading' ? <p>Loading…</p> : state === 'error' ?
      <button onClick={() => refresh(v => v + 1)}>Couldn’t load requests. Retry</button> :
      rows.length === 0 ? <p>{commercial ? 'No change requests' : 'No technical queries'}</p> :
      rows.map(row => <details className="rounded-lg border p-3" key={row.id}>
        <summary className="cursor-pointer break-words"><span className="mr-3 font-mono">{row.number}</span>{row.title}
          <span className="ml-3 text-sm font-medium">{row.status}</span></summary>
        <p className="mt-3 whitespace-pre-wrap break-words">{row.question_text}</p>
        {row.official_response && <p className="mt-3 whitespace-pre-wrap break-words border-l-2 border-blue-600 pl-3"><strong>Response</strong><br/>{row.official_response}</p>}
      </details>)}
  </section>;
}
