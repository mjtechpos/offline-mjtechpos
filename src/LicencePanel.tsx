import React, { useState } from 'react';
import { activate, licenceStatus, phoneId } from './licence';
import { DEVELOPER } from './brand';

export default function LicencePanel() {
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');
  const s = licenceStatus();
  const apply = () => { try { setMsg(`Accepted. Paid until ${activate(code)}.`); setCode(''); } catch (e: any) { setMsg(e.message); } };
  return (
    <div className="text-xs space-y-2 bg-slate-950 border border-slate-800 rounded-2xl p-4">
      <p className="font-bold">{s.trial ? 'Free trial' : 'Paid'} until {s.paid_until}{s.suspended ? '. New sales are stopped.' : ''}</p>
      <p>Phone ID: <span className="font-mono text-amber-400 select-all">{phoneId()}</span></p>
      <p className="text-slate-500">K150 a month. To pay, send your Phone ID to {DEVELOPER.phone}, then paste the code you get back.</p>
      <textarea className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 font-mono" rows={3} value={code} onChange={e => setCode(e.target.value)} placeholder="Licence code" />
      <button type="button" onClick={apply} disabled={!code.trim()} className="w-full py-2.5 rounded-xl bg-amber-500 disabled:opacity-50 text-slate-950 font-extrabold">Activate</button>
      {msg && <p className="text-amber-400">{msg}</p>}
    </div>
  );
}
