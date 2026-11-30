const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export const money = (cents: number) => currency.format(cents / 100);

// Ten points represent one stored USD cent.
export const pointsPerCent = 10;
const pointsFormat = new Intl.NumberFormat('en-US');
export const points = (cents: number) => pointsFormat.format(cents * pointsPerCent) + ' pts';

export function parsePoints(value: string) {
  if (!/^\d{1,11}$/.test(value)) return null;
  const cents = Number(value) / pointsPerCent;
  return Number.isInteger(cents) && cents > 0 && cents <= 2147483647 ? cents : null;
}

export function parseCents(value: string) {
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return cents > 0 && cents <= 2147483647 ? cents : null;
}

export function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function parseDestination(method: string, input: FormData) {
  const get = (key: string) => String(input.get(key) ?? '').trim();
  if (method === 'esewa' || method === 'khalti') {
    const mobile = get('mobile');
    return /^9\d{9}$/.test(mobile)
      ? { fields: { mobile }, mask: (method === 'esewa' ? 'eSewa' : 'Khalti') + ' •••• ' + mobile.slice(-4) }
      : null;
  }
  if (method !== 'bank') return null;
  const name = get('beneficiary');
  const bank = get('bank');
  const account = get('account').replaceAll(' ', '');
  const routing = get('routing');
  if (!name || name.length > 80 || !bank || bank.length > 80
    || !/^[0-9A-Z-]{4,34}$/i.test(account) || !/^[\w -]{0,40}$/.test(routing)) return null;
  return { fields: { name, bank, account, routing }, mask: 'Bank •••• ' + account.slice(-4) };
}
