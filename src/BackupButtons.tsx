import React, { useState } from 'react';
import { restoreBackup, saveBackup } from './backup';

export default function BackupButtons({ canSave = true }: { canSave?: boolean }) {
  const [msg, setMsg] = useState('');
  const run = async (fn: () => Promise<void>) => {
    setMsg('');
    try { await fn(); } catch (e: any) { if (!/cancel/i.test(e?.message || '')) setMsg(e?.message || String(e)); }
  };
  const button = 'block w-full py-3 text-center rounded-2xl border border-amber-500 text-amber-400 font-bold text-sm cursor-pointer';
  return (
    <div className="space-y-2">
      {canSave && <>
        <button type="button" className={button} onClick={() => run(saveBackup)}>Save a backup</button>
        <p className="text-[11px] text-slate-500">Send it off this phone (WhatsApp, Drive, email). Keep it private: it holds all your shop’s records.</p>
      </>}
      <label className={button}>Restore from a backup
        <input type="file" className="hidden" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) run(() => restoreBackup(f)); }} />
      </label>
      {msg && <p className="text-xs text-rose-400">{msg}</p>}
    </div>
  );
}
