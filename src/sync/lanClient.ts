/**
 * Talks to the shop's host computer on the local network. It offers the same calls the app makes on the Supabase
 * client, so sign-in, Team and sync work unchanged against the Windows host (desktop/server.cjs).
 */
import { Capacitor, CapacitorHttp } from '@capacitor/core';

const HOST_KEY = 'mjtech-host';
const SESSION_KEY = 'mjtech-lan-session';
const native = Capacitor.isNativePlatform();
const read = (k: string) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
const write = (k: string, v: string) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch { /* private mode */ } };

/** The Windows app serves its own screens, so there the host is simply this address. Phones are told it once. */
export const isHostComputer = !native;
export const hostUrl = () => (native ? read(HOST_KEY) : location.origin);

async function post(url: string, body: any, token?: string): Promise<{ status: number; json: any }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (native) { // native request: the app's page is https, the host on the Wi-Fi is plain http
    const r = await CapacitorHttp.post({ url, headers, data: body, connectTimeout: 6000, readTimeout: 20000 });
    return { status: r.status, json: typeof r.data === 'string' ? JSON.parse(r.data) : r.data };
  }
  const r = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json() };
}

/** Check an address typed on a phone and remember it. Returns '' or what is wrong. */
export async function connectToHost(typed: string): Promise<string> {
  let url = typed.trim().replace(/\/+$/, '');
  if (!url) return 'Type the address shown on the host computer.';
  if (!/^https?:\/\//.test(url)) url = 'http://' + url;
  if (!/:\d+$/.test(url)) url += ':4800';
  try {
    const { json } = await post(url + '/api/ping', {});
    if (json?.data?.app !== 'mjtech-pos-host') return 'That address is not a MjTech POS host.';
  } catch { return 'Cannot reach the host. Check this phone is on the same Wi-Fi and the computer app is open.'; }
  write(HOST_KEY, url);
  return '';
}
export const forgetHost = () => { write(HOST_KEY, ''); write(SESSION_KEY, ''); };

type Session = { access_token: string; user: { id: string; email: string } };
export function createLanClient() {
  const listeners = new Set<(event: string, s: Session | null) => void>();
  const current = (): Session | null => { try { return JSON.parse(read(SESSION_KEY)); } catch { return null; } };
  const setSession = (s: Session | null) => { write(SESSION_KEY, s ? JSON.stringify(s) : ''); listeners.forEach(f => f(s ? 'SIGNED_IN' : 'SIGNED_OUT', s)); };

  async function call(name: string, body: any): Promise<{ data: any; error: any }> {
    try {
      const { status, json } = await post(`${hostUrl()}/api/${name}`, body, current()?.access_token);
      if (status === 401) setSession(null);
      return json.error ? { data: null, error: json.error } : { data: json.data, error: null };
    } catch {
      // the wording matters: the app treats "network" errors as "offline, try the saved sign-in"
      return { data: null, error: { name: 'AuthRetryableFetchError', message: 'network: cannot reach the host computer' } };
    }
  }

  const query = (table: string) => {
    const spec: any = { table, filters: [] as any[] };
    let rows: any, single = false;
    const q: any = {
      select: (columns: string) => { spec.columns = columns; return q; },
      eq: (col: string, v: any) => { spec.filters.push(['eq', col, v]); return q; },
      gt: (col: string, v: any) => { spec.filters.push(['gt', col, v]); return q; },
      order: (col: string) => { spec.order = col; return q; },
      limit: (n: number) => { spec.limit = n; return q; },
      maybeSingle: () => { single = true; return q; },
      upsert: (r: any) => { rows = r; return q; },
      then: (ok: any, bad: any) => (rows !== undefined ? call('upsert', { table, rows }) : call('select', spec))
        .then(res => (single && !res.error ? { data: res.data?.[0] ?? null, error: null } : res)).then(ok, bad),
    };
    return q;
  };

  const signedIn = async (name: string, body: any) => {
    const { data, error } = await call(name, body);
    if (!error) setSession(data.session);
    return { data: { session: data?.session ?? null, user: data?.session?.user ?? null }, error };
  };

  return {
    from: query,
    rpc: (fn: string, args: any) => call('rpc', { fn, args }),
    functions: {
      invoke: async (_name: string, { body }: any) => {
        const { data, error } = await call('staff', body);
        return { data, error: error ? { message: error.message, context: { json: async () => ({ error: error.message }) } } : null };
      },
    },
    auth: {
      signInWithPassword: (c: { email: string; password: string }) => signedIn('signin', c),
      signUp: (c: { email: string; password: string; options?: any }) => signedIn('signup', { email: c.email, password: c.password, name: c.options?.data?.name }),
      recover: (email: string, code: string, password: string) => signedIn('recover', { email, code, password }),
      getSession: async () => ({ data: { session: current() } }),
      getUser: async () => ({ data: { user: current()?.user ?? null }, error: null }),
      onAuthStateChange: (f: (event: string, s: Session | null) => void) => {
        listeners.add(f);
        return { data: { subscription: { unsubscribe: () => listeners.delete(f) } } };
      },
      signOut: async () => { await call('signout', {}); setSession(null); return { error: null }; },
    },
  };
}
