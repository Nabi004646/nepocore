async function importKey(encoded: string) {
  const raw = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
  if (raw.length !== 32) throw new Error('Invalid destination encryption key');
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function seal(key: string, context: string, value: object) {
  const encoder = new TextEncoder();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(context) },
    await importKey(key),
    encoder.encode(JSON.stringify(value))
  );
  const bytes = new Uint8Array(encrypted);
  let raw = '';
  for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return 'v1.' + btoa(String.fromCharCode(...iv)) + '.' + btoa(raw);
}

export async function unseal(key: string, context: string, cipher: string) {
  const [version, nonce, data] = cipher.split('.');
  if (version !== 'v1' || !nonce || !data) throw new Error('Unknown destination format');
  const iv = Uint8Array.from(atob(nonce), (char) => char.charCodeAt(0));
  const raw = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(context) },
    await importKey(key),
    raw
  );
  return JSON.parse(new TextDecoder().decode(plain)) as Record<string, string>;
}
