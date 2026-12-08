import { createClient } from 'npm:@supabase/supabase-js@2.119.0';
import { emailForLogin, normalizeOwnerPin, normalizeUsername } from '../owner-account/login.ts';
import { pinPassword } from '../owner-account/pin-password.ts';

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Cache-Control': 'no-store',
};
const denied = () => Response.json({ code: 'credentials' }, { status: 401, headers });
const unavailable = () => Response.json({ code: 'unavailable' }, { status: 503, headers });

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return new Response(null, { status: 405, headers });
  const body = await request.json().catch(() => null);
  const username = typeof body?.username === 'string' ? normalizeUsername(body.username) : null;
  const pin = typeof body?.pin === 'string' ? normalizeOwnerPin(body.pin) : null;
  if (!username || !pin) return denied();

  const url = Deno.env.get('SUPABASE_URL');
  const secretKey = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const publishableKey = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') ?? '{}').default ?? Deno.env.get('SUPABASE_ANON_KEY');
  if (!url || !secretKey || !publishableKey) return unavailable();

  const options = { auth: { persistSession: false, autoRefreshToken: false } };
  const admin = createClient(url, secretKey, options);
  const { data: reservation, error: reserveProblem } = await admin.rpc('reserve_owner_pin_attempt', { target_username: username }).maybeSingle();
  if (reserveProblem) return unavailable();
  if (!reservation) return denied();

  const client = createClient(url, publishableKey, options);
  const { data, error } = await client.auth.signInWithPassword({ email: emailForLogin(username)!, password: await pinPassword(pin, reservation.pin_key) });
  if (error || !data.session || data.user?.id !== reservation.viewer_id) return denied();

  await admin.from('workspace_owner_access').update({ pin_attempts: 0, pin_window_started_at: null }).eq('viewer_id', reservation.viewer_id);
  return Response.json({ access_token: data.session.access_token, refresh_token: data.session.refresh_token }, { headers });
});
