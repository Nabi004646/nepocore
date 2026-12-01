import { money, points } from './money.ts';
import { Empty } from './views.tsx';

const timestamp = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC'
});

function ActivityTime({ value }: { value: string }) {
  return <time datetime={value}>{timestamp.format(new Date(value))} UTC</time>;
}

const events: Record<string, [string, string]> = {
  pending: ['Reward under review', 'Waiting for the ad provider to confirm this reward.'],
  settled: ['Reward credited', 'These points moved into your available balance.'],
  reversed: ['Reward reversed', 'The provider reversed this reward. These points can no longer be withdrawn.'],
  withdrawal_requested: ['Withdrawal requested', 'These points were reserved for the withdrawal.'],
  withdrawal_paid: ['Withdrawal paid', 'Nepocore recorded the payout as complete.'],
  withdrawal_rejected: ['Points returned', 'The withdrawal was declined and the reserved points returned to your available balance.']
};

export function WalletTimeline({ entries }: {
  entries: { id: number; created_at: string; kind: string; bucket: string; cents: number; campaign?: string }[];
}) {
  if (!entries.length) return <Empty title="No wallet activity yet" detail="Verified rewards and withdrawal activity will appear here."/>;
  return <ul class="activity-list" role="list">{entries.map(entry => {
    const [name, description] = events[entry.kind] ?? ['Balance updated', 'This entry was recorded in your wallet.'];
    return <li class="card activity-row" key={entry.id}>
      <div><h3>{name}</h3>{entry.campaign && <p class="activity-campaign">{entry.campaign}</p>}
        <p>{description}</p><ActivityTime value={entry.created_at}/></div>
      <strong>{points(entry.cents)}</strong>
    </li>;
  })}</ul>;
}

const withdrawalStatuses: Record<string, [string, string]> = {
  pending: ['Under review', 'Nepocore has received your request and reserved the points while it is reviewed.'],
  approved: ['Approved', 'Your request passed review and is waiting for payment.'],
  rejected: ['Declined', 'Your reserved points were returned to your wallet. Contact support with the request ID for details.'],
  paid: ['Paid', 'Nepocore recorded the transfer as complete.']
};

export function WithdrawalTracker({ requests, selected }: {
  requests: { id: string; created_at: string; updated_at: string; paid_at: string | null; cents: number; status: string; destination?: string }[];
  selected?: string;
}) {
  if (!requests.length) return <Empty title="No withdrawal requests yet" detail="When you request a withdrawal, you can check its status here."/>;
  return <div class="withdrawal-tracker">{requests.map(request => {
    const [status, explanation] = withdrawalStatuses[request.status] ?? ['Status unavailable', 'Contact support with the request ID.'];
    return <details class="card" id={'withdrawal-' + request.id} open={selected === request.id} key={request.id}>
      <summary><strong>{points(request.cents)}</strong><span>{status}</span><ActivityTime value={request.created_at}/></summary>
      <p>{explanation}</p>
      <dl>
        <dt>Requested</dt><dd><ActivityTime value={request.created_at}/></dd>
        <dt>{request.paid_at ? 'Paid on' : 'Status updated'}</dt><dd><ActivityTime value={request.paid_at ?? request.updated_at}/></dd>
        <dt>USD equivalent</dt><dd>{money(request.cents)}</dd>
        {request.destination && <><dt>Destination</dt><dd>{request.destination}</dd></>}
        <dt>Request ID</dt><dd><code>{request.id}</code></dd>
      </dl>
      <a class="tile-link" href="/contact?topic=withdrawal">Contact support</a>
    </details>;
  })}</div>;
}
