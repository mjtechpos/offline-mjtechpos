import nacl from 'tweetnacl';
import pem from '../desktop/licence-public.cjs?raw';
import { getValue, setValue } from './storage';

/** Monthly licence for the phone-only app, checked offline. Codes come from tools/licence.cjs, as for the Windows host. */
const TRIAL_DAYS = 14, GRACE_DAYS = 3, DAY = 86400000;
const day = (t: number) => { const d = new Date(t); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const bytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

export function phoneId(): string {
  let id = getValue('licence:id');
  if (!id) { id = Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(16).padStart(2, '0')).join('').toUpperCase(); setValue('licence:id', id); }
  return id;
}

/** The paid-until date in a genuine code for this phone, or null. */
function readCode(code: string): string | null {
  try {
    const [body, sig] = String(code).replace(/\s+/g, '').split('.');
    const data = bytes(body);
    const key = bytes(/KEY-----(?:\\n|\s)*([A-Za-z0-9+/=]+)/.exec(pem)![1]).slice(-32);
    if (!nacl.sign.detached.verify(data, bytes(sig), key)) return null;
    const [id, until] = new TextDecoder().decode(data).split('|');
    return id === phoneId() && /^\d{4}-\d\d-\d\d$/.test(until) ? until : null;
  } catch { return null; }
}

export function licenceStatus() {
  if (!getValue('licence:installed')) setValue('licence:installed', Date.now());
  // the latest time ever seen, so putting the phone's date back does not extend a licence
  const now = Math.max(Date.now(), getValue('licence:seen') || 0);
  if (now - (getValue('licence:seen') || 0) > 3600000) setValue('licence:seen', now);
  const paid = readCode(getValue('licence:code'));
  const until = paid || day(getValue('licence:installed') + TRIAL_DAYS * DAY);
  const grace = paid ? GRACE_DAYS : 0;
  return { paid_until: until, grace_days: grace, suspended: day(now) > day(Date.parse(`${until}T12:00:00`) + grace * DAY), trial: !paid };
}

export function activate(code: string): string {
  const until = readCode(code);
  if (!until) throw new Error('This code is not valid for this phone.');
  const old = readCode(getValue('licence:code'));
  if (old && until < old) throw new Error(`The current code already runs to ${old}.`);
  setValue('licence:code', code.replace(/\s+/g, ''));
  setValue('licence:seen', Date.now()); // a new payment also clears a wrongly set phone date
  window.dispatchEvent(new Event('subscription-check'));
  return until;
}
