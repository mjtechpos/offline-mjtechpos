import { Capacitor } from '@capacitor/core';
import { exportAll, importAll } from './storage';

/** Backup and restore for a shop whose records live only on this device (no cloud, no shop computer). */
export async function saveBackup() {
  const json = JSON.stringify({ app: 'mjtech-pos', version: 1, made: new Date().toISOString(), ...(await exportAll()) });
  const fileName = `pos-backup-${new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-')}.json`;
  if (Capacitor.isNativePlatform()) {
    const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem');
    const { Share } = await import('@capacitor/share');
    const { uri } = await Filesystem.writeFile({ path: fileName, data: json, directory: Directory.Cache, encoding: Encoding.UTF8 });
    await Share.share({ title: fileName, files: [uri], dialogTitle: 'Save the backup somewhere off this phone' });
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** Replaces everything on this device with the file's contents. The whole file is checked before anything is erased. */
export async function restoreBackup(file: File) {
  let b: any;
  try { b = JSON.parse(await file.text()); } catch { throw new Error('That file is not a backup, or it is damaged.'); }
  const ok = b?.app === 'mjtech-pos' && b.version === 1 && b.kv && Object.values(b.kv).every(v => typeof v === 'string')
    && Array.isArray(b.records) && b.records.every((r: any) => [r?.collection, r?.id, r?.json].every(v => typeof v === 'string'));
  if (!ok) throw new Error('That file is not a backup, or it is damaged.');
  if (!window.confirm(`Restore the backup made on ${new Date(b.made).toLocaleString()}? Everything on this device now is replaced.`)) return;
  await importAll(b.kv, b.records);
  window.location.reload();
}
