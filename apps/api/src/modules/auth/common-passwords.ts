export const COMMON_PASSWORDS = new Set([
  '1234567890',
  '12345678901',
  '123456789012',
  'password12',
  'password123',
  'password1234',
  'qwertyuiop',
  'qwerty12345',
  'welcome123',
  'welcome1234',
  'letmein123',
  'admin12345',
  'administrator',
  'iloveyou123',
  'monkey1234',
  'dragon1234',
  'sunshine12',
  'princess12',
  'football12',
  'baseball12',
  'superman12',
  'trustno123',
  'passw0rd12',
  'changeme12',
  'changeme123',
  '0000000000',
  '1111111111',
  'abcdefghij',
]);

export function isCommonPassword(password: string): boolean {
  const normalized = password.trim().toLowerCase();
  if (COMMON_PASSWORDS.has(normalized)) return true;
  if (/^(.)\1+$/.test(normalized)) return true;
  return false;
}
