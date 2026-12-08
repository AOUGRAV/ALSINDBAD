export async function pinPassword(pin: string, secret: string) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signed = await crypto.subtle.sign('HMAC', key, encoder.encode(pin));
  return 'Pin1!' + Array.from(new Uint8Array(signed), byte => byte.toString(16).padStart(2, '0')).join('');
}
