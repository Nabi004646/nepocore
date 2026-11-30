export type VerifiedEvent = {
  eventId: string;
  sessionId: string;
  status: 'pending' | 'settled' | 'reversed';
  cents: number;
};

export interface AdProvider {
  listEligibleAds(userId: string, country: string): Promise<readonly string[]>;
  createSession(userId: string, campaignId: string): Promise<URL | null>;
  verifyCallback(request: Request): Promise<VerifiedEvent | null>;
}

export const adscend: AdProvider = {
  async listEligibleAds() {
    return [];
  },
  async createSession() {
    return null;
  },
  async verifyCallback() {
    return null;
  }
};

export async function handleWebhook(request: Request, provider: string): Promise<Response> {
  if (provider !== 'adscend') return new Response(null, { status: 404 });
  // Disabled until there is a documented and approved verification protocol.
  await adscend.verifyCallback(request);
  return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } });
}
