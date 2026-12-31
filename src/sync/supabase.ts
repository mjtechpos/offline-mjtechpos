import { createClient } from '@supabase/supabase-js';
import { createLanClient } from './lanClient';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const STORE_ID = (import.meta.env.VITE_STORE_ID as string | undefined) || 'bar-main';

/** Built for a local host (Windows) instead of the cloud: npm run build:lan. */
export const LAN = import.meta.env.VITE_LAN === '1';

/** null when no keys are configured: the app then simply runs offline-only. */
export const supabase: any = LAN ? createLanClient() : url && key
  ? createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true } })
  : null;

// A MiFi with no internet (or no network at all, on the host itself) must not stop the app talking to the host.
if (LAN) Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
