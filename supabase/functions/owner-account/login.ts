export function normalizeUsername(value: string) {
  const username = value.trim().toLowerCase();
  return /^[a-z0-9][a-z0-9_-]{2,31}$/.test(username) ? username : null;
}

export function emailForLogin(value: string) {
  const identifier = value.trim();
  if (identifier.includes('@')) return identifier;
  const username = normalizeUsername(identifier);
  return username ? `${username}@alsindbad-login.invalid` : null;
}

export function normalizeOwnerPin(value: string) {
  const pin = value.trim().replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) - (digit <= '٩' ? 0x660 : 0x6f0)));
  return /^\d{4}$/.test(pin) ? pin : null;
}
