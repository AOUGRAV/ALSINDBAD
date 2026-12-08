import { createClient } from 'npm:@supabase/supabase-js@2.119.0';
import { emailForLogin, normalizeOwnerPin, normalizeUsername } from './login.ts';
import { pinPassword } from './pin-password.ts';

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Cache-Control': 'no-store',
};
const json = (value: object, status = 200) => Response.json(value, { status, headers });
const fail = (code: string, status: number) => json({ code }, status);

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return fail('method', 405);
  const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return fail('session', 401);

  const projectUrl = Deno.env.get('SUPABASE_URL');
  const secretKeys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}');
  const serviceKey = secretKeys.default ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!projectUrl || !serviceKey) return fail('server', 503);
  const client = createClient(projectUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: { user }, error: authProblem } = await client.auth.getUser(token);
  if (authProblem || !user) return fail('session', 401);

  const { data: member, error: memberProblem } = await client.from('workspace_members').select('user_id').eq('user_id', user.id).maybeSingle();
  if (memberProblem) return fail('server', 503);
  if (!member) return fail('access', 403);

  const body = await request.json().catch(() => null);
  if (body?.action !== 'status' && body?.action !== 'save') return fail('input', 400);
  const access = client.from('workspace_owner_access');
  const { data: existing, error: lookupProblem } = await access.select('viewer_id, username, pin_key').eq('workspace_id', user.id).maybeSingle();
  if (lookupProblem) return fail('server', 503);
  if (body.action === 'status') return json({ username: existing?.username ?? null });

  const username = existing?.username ?? (typeof body.username === 'string' ? normalizeUsername(body.username) : null);
  if (!username || typeof body.password !== 'string') return fail('input', 400);
  const pin = normalizeOwnerPin(body.password);
  if (!pin && (body.password.length < 10 || new TextEncoder().encode(body.password).length > 72)) return fail('input', 400);
  const pinKey = existing?.pin_key ?? (crypto.randomUUID() + crypto.randomUUID());
  const password = pin ? await pinPassword(pin, pinKey) : body.password;

  if (existing) {
    const { error } = await client.auth.admin.updateUserById(existing.viewer_id, { password });
    if (error) return fail(error.status === 422 || error.status === 400 ? 'password' : 'server', error.status === 422 || error.status === 400 ? 400 : 503);
    const { error: resetProblem } = await access.update({ pin_attempts: 0, pin_window_started_at: null }).eq('workspace_id', user.id);
    if (resetProblem) return fail('server', 503);
    return json({ username });
  }

  const { data, error } = await client.auth.admin.createUser({ email: emailForLogin(username)!, password, email_confirm: true });
  if (error || !data.user) {
    if (error?.code === 'email_exists' || error?.code === 'user_already_exists') return fail('taken', 409);
    return fail(error?.status === 422 || error?.status === 400 ? 'password' : 'server', error?.status === 422 || error?.status === 400 ? 400 : 503);
  }

  const { error: linkProblem } = await access.insert({ workspace_id: user.id, viewer_id: data.user.id, username, pin_key: pinKey });
  if (linkProblem) {
    const { data: linked, error: verifyProblem } = await access.select('viewer_id').eq('viewer_id', data.user.id).maybeSingle();
    if (linked) return json({ username });
    if (!verifyProblem) await client.auth.admin.deleteUser(data.user.id);
    return fail(linkProblem.code === '23505' ? 'conflict' : 'server', linkProblem.code === '23505' ? 409 : 503);
  }
  return json({ username });
});
