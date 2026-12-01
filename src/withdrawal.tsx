import { money, parseDestination, points, pointsPerCent } from './money.ts';

const providers = [
  { id: 'esewa', name: 'eSewa', domain: 'esewa.com.np' },
  { id: 'khalti', name: 'Khalti', domain: 'khalti.com' },
  { id: 'bank', name: 'Bank transfer', domain: 'globalimebank.com' }
];
const limit = 256 * 1024;

export function WithdrawalOptions({ balance, enabled = [], minimum }: {
  balance: number; enabled?: string[]; minimum?: number;
}) {
  return <><div class="payout-hero"><div><h1>Withdraw</h1><a class="tile-link" href="/transactions#withdrawal-history">Track withdrawals →</a></div><div class="payout-balance"><h2>Available balance</h2><strong>{points(balance)}</strong> <span>({money(balance)} USD)</span></div></div>
    <p>1,000 points = $1 USD. Choose how to identify your payout destination. Upload a receiving QR or payment document (PNG or JPEG, up to 256 KB). Keep passwords, PINs and card security details out of uploads.</p>
    <div class="withdrawal-choices">{['qr', 'details'].map(mode => <section class="card withdrawal-choice"><h2>{mode === 'qr' ? 'Upload your QR' : 'Enter account details'}</h2>
      {providers.map(provider => {
        const ready = enabled.includes(provider.id) && minimum !== undefined && balance >= minimum;
        return <details name="withdraw-method"><summary><img width="24" height="24" loading="lazy" alt="" referrerpolicy="no-referrer" src={'https://www.google.com/s2/favicons?sz=64&domain=' + provider.domain}/>{provider.name}</summary>
          <form class="stack" method="post" action="/withdraw" enctype="multipart/form-data">
            <input type="hidden" name="key" value={crypto.randomUUID()}/><input type="hidden" name="mode" value={mode}/><input type="hidden" name="method" value={provider.id}/>
            {mode === 'details' && (provider.id === 'bank' ? <>
              <label>Account holder name<input name="beneficiary" maxlength={80} required/></label>
              <label>Bank name<input name="bank" placeholder="e.g. Global IME Bank" maxlength={80} required/></label>
              <label>Account number or IBAN<input name="account" maxlength={34} required/></label>
            </> : <label>{provider.name} registered mobile number<input name="mobile" inputmode="numeric" pattern="9[0-9]{9}" maxlength={10} required/></label>)}
            <label>{mode === 'qr' ? 'Receiving QR image' : 'Supporting image (optional)'}<input type="file" name="attachment" accept="image/png,image/jpeg" required={mode === 'qr'}/></label>
            <label>Amount in points<input name="amount_points" type="number" min={(minimum ?? 1) * pointsPerCent} max={balance * pointsPerCent} step={pointsPerCent} required/></label>
            <button disabled={!ready}>Request withdrawal</button>{!ready && <p>{enabled.includes(provider.id) && minimum ? 'Minimum available balance: ' + points(minimum) : 'This payout method is awaiting activation.'}</p>}
          </form></details>;
      })}</section>)}</div></>;
}

function base64(bytes: Uint8Array) {
  let raw = '';
  for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(raw);
}

export async function payoutDestination(method: string, form: FormData) {
  const provider = providers.find(p => p.id === method);
  if (!provider) return null;
  const qr = form.get('mode') === 'qr';
  const dest = qr ? { fields: {}, mask: provider.name + ' QR' } : parseDestination(method, form);
  if (!dest) return null;
  const file = form.get('attachment');
  if (!file || typeof file === 'string' || !file.size) return qr ? null : dest;
  if (file.size > limit) return null;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const png = [137,80,78,71,13,10,26,10].every((v,i) => bytes[i] === v);
  const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (!png && !jpeg) return null;
  return { ...dest, fields: { ...dest.fields, image: 'data:image/' + (png ? 'png' : 'jpeg') + ';base64,' + base64(bytes) } };
}
