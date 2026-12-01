const callbackPath = '/webhooks/timewall';
const senderIps = new Set(['18.156.132.55', '51.81.120.73', '142.111.248.18']);
const callbackFields = new Set(['userid', 'txid', 'revenue', 'currency', 'type', 'withdrawid']);

type TimeWallBindings = {
  TIMEWALL_SECRET_KEY?: string;
  WEBHOOK_LIMIT?: RateLimit;
};

export async function timeWallTestPostback(request: Request, env: TimeWallBindings) {
  const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' };
  const reply = (status: number, body: string) => new Response(body, { status, headers });
  const url = new URL(request.url);
  if (url.origin !== 'https://nepocore.com' || url.pathname !== callbackPath) return reply(404, 'Not found');
  if (request.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: { ...headers, Allow: 'GET' } });
  if (!env.TIMEWALL_SECRET_KEY) return reply(503, 'TimeWall test receiver is awaiting configuration');
  const sender = request.headers.get('CF-Connecting-IP');
  if (!sender || !senderIps.has(sender)) return reply(403, 'Forbidden');
  if (env.WEBHOOK_LIMIT && !(await env.WEBHOOK_LIMIT.limit({ key: 'timewall-test:' + sender })).success) return reply(429, 'Too many requests');
  if (url.search.length > 4096) return reply(400, 'Invalid callback');

  const seen = new Set<string>();
  const fields: Array<[string, string]> = [];
  for (const [name, value] of url.searchParams) {
    if (seen.has(name) || (name !== 'signature' && !callbackFields.has(name))) return reply(400, 'Invalid callback');
    seen.add(name);
    if (name !== 'signature') fields.push([name, value]);
  }
  if (fields.length !== callbackFields.size) return reply(400, 'Invalid callback');
  const signature = url.searchParams.get('signature') ?? '';
  if (!/^[a-f0-9]{64}$/.test(signature)) return reply(403, 'Forbidden');

  fields.sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
  const message = url.origin + callbackPath + fields.map(([name, value]) => name + value).join('');
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(env.TIMEWALL_SECRET_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const bytes = Uint8Array.from(signature.match(/../g) ?? [], byte => Number.parseInt(byte, 16));
  if (!(await crypto.subtle.verify('HMAC', key, bytes, encoder.encode(message)))) return reply(403, 'Forbidden');

  // Only a publisher test is supported. No callback may mutate a member wallet here.
  console.info('TimeWall test postback verified');
  return reply(200, 'OK');
}
