import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import type { Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';

export type Bindings = {
  SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
  SUPABASE_SECRET_KEY?: string;
  DESTINATION_KEY?: string;
  SITE_ORIGIN: string;
  SITE_NAME: string;
  SUPPORT_MAIL?: SendEmail;
  SUPPORT_RECIPIENT?: string;
  SUPPORT_SENDER?: string;
  TURNSTILE_SITE_KEY?: string;
  AUTH_LIMIT?: RateLimit;
  WEBHOOK_LIMIT?: RateLimit;
  TIMEWALL_SECRET_KEY?: string;
};
export type AppEnv = { Bindings: Bindings };
export type AppContext = Context<AppEnv>;

export function auth(c: AppContext) {
  if (!c.env.SUPABASE_URL || !c.env.SUPABASE_PUBLISHABLE_KEY) return null;
  return createServerClient(c.env.SUPABASE_URL, c.env.SUPABASE_PUBLISHABLE_KEY, {
    cookieOptions: {
      httpOnly: true, sameSite: 'lax', secure: c.env.SITE_ORIGIN.startsWith('https:'),
      path: '/'
    },
    cookies: {
      getAll: () => Object.entries(getCookie(c)).map(([name, value]) => ({ name, value })),
      setAll(cookies) {
        for (const { name, value, options } of cookies) {
          // Preserve Supabase's persistent expiry and zero-age cookie removals.
          setCookie(c, name, value, { ...options, path: '/', httpOnly: true,
            secure: c.env.SITE_ORIGIN.startsWith('https:'), sameSite: 'Lax' });
        }
      }
    }
  });
}

export function database(env: Bindings) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) throw new Error('Database is not configured');
  return createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
  });
}

type Result<T> = { data: T; error: unknown };
export function optionalData<T>(result: Result<T>): T {
  if (result.error) throw new Error('Database request failed');
  return result.data;
}

export function requireData<T>(result: Result<T>): NonNullable<T> {
  const data = optionalData(result);
  if (data == null) throw new Error('Database returned no data');
  return data;
}

export async function getMember(c: AppContext) {
  const session = auth(c);
  if (!session) return null;
  const { data: { user } } = await session.auth.getUser();
  if (!user?.email_confirmed_at) return null;
  const db = database(c.env);
  const profile = optionalData(await db.from('nepocore_profiles').select('display_name,country,status').eq('user_id', user.id).maybeSingle());
  if (!profile) return null;
  return { session, user, db, profile };
}

export async function hasAdminAccess(m: NonNullable<Awaited<ReturnType<typeof getMember>>>) {
  if (m.profile.status !== 'active') return false;
  const { data } = await m.session.auth.getClaims();
  const claims = data?.claims;
  if (claims?.sub !== m.user.id || claims.aal !== 'aal2') return false;
  const now = Math.floor(Date.now() / 1000);
  const recent = Array.isArray(claims.amr) && claims.amr.some((entry) =>
    typeof entry === 'object' && entry !== null && 'method' in entry && entry.method === 'totp'
    && 'timestamp' in entry && typeof entry.timestamp === 'number'
    && entry.timestamp >= now - 900 && entry.timestamp <= now + 30
  );
  if (!recent) return false;
  // getMember obtains the user from Auth, so a removed factor cannot keep
  // granting admin access through a previously issued token.
  if (!m.user.factors?.some(factor => factor.factor_type === 'totp' && factor.status === 'verified')) return false;
  return Boolean(optionalData(await m.db.from('nepocore_user_roles').select('role').eq('user_id', m.user.id).eq('role', 'admin').maybeSingle()));
}
