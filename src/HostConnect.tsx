import React, { useState } from 'react';
import { connectToHost } from './sync/lanClient';

/** Phones only, first start: which computer is the shop's host? */
export default function HostConnect() {
  const [address, setAddress] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const connect = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg('');
    const problem = await connectToHost(address);
    if (problem) { setMsg(problem); setBusy(false); } else window.location.reload();
  };
  return (
    <div className="app-bg min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
      <form onSubmit={connect} className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-3xl p-7 space-y-4 shadow-2xl">
        <h1 className="font-extrabold text-xl">Connect to the shop computer</h1>
        <p className="text-xs text-slate-400">Join the shop's Wi-Fi. On the computer open the menu Host, then "Address for phones", and type it here.</p>
        <input className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-amber-500"
          placeholder="192.168.1.10" inputMode="url" autoCapitalize="none" value={address} onChange={e => setAddress(e.target.value)} />
        {msg && <p className="text-xs text-rose-400">{msg}</p>}
        <button disabled={busy} className="w-full py-3 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-extrabold text-sm rounded-2xl">{busy ? 'Connecting…' : 'Connect'}</button>
      </form>
    </div>
  );
}
