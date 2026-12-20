import {StrictMode, useState, type FormEvent} from 'react';
import {createRoot} from 'react-dom/client';
import {getApiBaseUrl, clearToken} from './api';
import './index.css';

function CompanyServer() {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const url = new URL(String(new FormData(event.currentTarget).get('server')));
      if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error();
      const response = await fetch(url.origin + '/api/ready', {
        redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(10000)
      });
      const status = await response.json();
      if (!response.ok || !status.ready || status.db !== 'connected') throw new Error();
      clearToken();
      localStorage.setItem('fieldhub_https_origin', url.origin);
      location.reload();
    } catch {
      setError('Cannot reach FieldHub. Check the HTTPS address and your company network.');
      setBusy(false);
    }
  }
  return <main className="min-h-screen bg-slate-950 text-white p-8">
    <form onSubmit={connect} className="max-w-md mx-auto space-y-5">
      <h1 className="text-2xl font-bold">MEP FieldHub</h1>
      <label className="block">Company server
        <input className="block w-full mt-2 rounded bg-white text-slate-900 p-3" type="url" required name="server" placeholder="https://fieldhub.example.com" />
      </label>
      <p>Use only the address supplied by your administrator.</p>
      {error && <p role="alert">{error}</p>}
      <button disabled={busy} className="rounded bg-blue-600 px-4 py-3">{busy ? 'Checking…' : 'Connect'}</button>
    </form>
  </main>;
}

const root = createRoot(document.getElementById('root')!);
if ((window as any).Capacitor?.isNativePlatform?.() && !getApiBaseUrl()) {
  root.render(<CompanyServer />);
} else {
  import('./App.tsx').then(({default: App}) => root.render(<StrictMode><App /></StrictMode>));
}
