import type { Bindings } from './backend.ts';

const topics = {
  general: 'General question',
  account: 'Account access',
  withdrawal: 'Withdrawal',
  rewards: 'Rewards and campaigns'
} as const;

export function contactDelivery(env: Bindings) {
  const { SUPPORT_MAIL, SUPPORT_RECIPIENT, SUPPORT_SENDER } = env;
  if (SUPPORT_MAIL && SUPPORT_RECIPIENT && SUPPORT_SENDER) {
    return { mail: SUPPORT_MAIL, recipient: SUPPORT_RECIPIENT, sender: SUPPORT_SENDER };
  }
}

export function ContactPage({ ready, sent, error, values }: {
  ready: boolean; sent?: boolean; error?: string;
  values?: { name?: string; email?: string; topic?: string; reference?: string; message?: string };
}) {
  return <>
    <h1>Contact Nepocore Rewards</h1>
    <p>Get help with your account, rewards or a withdrawal.</p>
    <section class="card">
      {sent ? <p role="status"><strong>Message sent.</strong> Support can reply to the email address you provided.</p>
        : ready ? <form class="stack" method="post" action="/contact">
          {error && <p role="alert">{error}</p>}
          <label>Your name<input name="name" required maxlength={80} autocomplete="name" value={values?.name}/></label>
          <label>Email for replies<input name="email" type="email" required maxlength={254} autocomplete="email" value={values?.email}/></label>
          <label>Topic<select name="topic">{Object.entries(topics).map(([key, title]) =>
            <option value={key} selected={key === values?.topic}>{title}</option>)}</select></label>
          <label>Withdrawal reference (optional)<input name="reference" maxlength={80} value={values?.reference}/></label>
          <label>Message<textarea name="message" required minlength={10} maxlength={2000} rows={6}>{values?.message}</textarea></label>
          <div hidden><label>Website<input name="website" tabindex={-1} autocomplete="off"/></label></div>
          <small>Keep passwords, verification codes, bank details and payment QR codes out of your message.</small>
          <button>Send message</button>
        </form> : <p>Online support is being set up. You can find answers about points and payouts in <a class="tile-link" href="/how-rewards-work">How Rewards Work</a>.</p>}
    </section>
  </>;
}

export async function sendSupportMessage(delivery: NonNullable<ReturnType<typeof contactDelivery>>, form: FormData) {
  const read = (key: string) => {
    const value = form.get(key);
    return typeof value === 'string' ? value.trim() : '';
  };
  const values = { name: read('name'), email: read('email'), topic: read('topic'), reference: read('reference'), message: read('message') };
  if (read('website')) return {};
  const { name, email, topic, reference, message } = values;
  if (!name || name.length > 80 || email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)
      || !Object.hasOwn(topics, topic) || reference.length > 80 || message.length < 10 || message.length > 2000) {
    return { values, status: 400 as const, error: 'Check your email, topic and message, then try again.' };
  }
  try {
    await delivery.mail.send({
      from: { email: delivery.sender, name: 'Nepocore Rewards' },
      to: delivery.recipient,
      replyTo: email,
      subject: 'Nepocore support — ' + topics[topic as keyof typeof topics],
      text: ['Name: ' + name, 'Reply email: ' + email, 'Withdrawal reference: ' + (reference || 'None'), '', message].join('\n')
    });
    return {};
  } catch {
    return { values, status: 503 as const, error: 'Your message could not be sent. Please try again shortly.' };
  }
}
