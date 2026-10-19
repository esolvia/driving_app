type OtpResponseBody = {
  error?: unknown;
};

type OtpFetchResponse = {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
};

export type OtpFetch = (
  input: string,
  init: {
    method: 'POST';
    headers: { 'Content-Type': 'application/json' };
    body: string;
  },
) => Promise<OtpFetchResponse>;

export type OtpChannel = 'sms' | 'email';

export const RATE_LIMIT_FALLBACK = 'Too many attempts — wait 10 minutes and try again.';
export const SMS_FAILURE_FALLBACK = "We couldn't send a code by SMS — please contact support.";
export const EMAIL_FAILURE_FALLBACK = "We couldn't send a code by email. Try again.";

export class OtpRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'OtpRequestError';
  }
}

export function shouldOfferEmailFallback(
  error: unknown,
  channel: OtpChannel,
): boolean {
  return channel === 'sms'
    && error instanceof OtpRequestError
    && (error.status === 0 || error.status === 500 || error.status === 502);
}

function responseError(body: unknown): string {
  if (!body || typeof body !== 'object') return '';
  const error = (body as OtpResponseBody).error;
  return typeof error === 'string' ? error.trim() : '';
}

/**
 * Requests an OTP and preserves actionable server errors for the sign-up UI.
 * Fetch is injectable so the real request boundary can be unit tested.
 */
export async function requestOtpCode(
  apiBase: string,
  digits: string,
  channelOrFetch: OtpChannel | OtpFetch = 'sms',
  injectedFetch: OtpFetch = fetch,
): Promise<void> {
  const channel = typeof channelOrFetch === 'function' ? 'sms' : channelOrFetch;
  const fetchImpl = typeof channelOrFetch === 'function' ? channelOrFetch : injectedFetch;
  let resp: OtpFetchResponse;
  try {
    resp = await fetchImpl(`${apiBase}/api/auth/send-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: digits, channel }),
    });
  } catch {
    const fallback = channel === 'email' ? EMAIL_FAILURE_FALLBACK : SMS_FAILURE_FALLBACK;
    throw new OtpRequestError(fallback, 0);
  }
  const data = await resp.json();

  if (resp.ok) return;

  const serverError = responseError(data);
  if (resp.status === 429) {
    throw new OtpRequestError(serverError || RATE_LIMIT_FALLBACK, resp.status);
  }
  if (resp.status === 502) {
    const fallback = channel === 'email' ? EMAIL_FAILURE_FALLBACK : SMS_FAILURE_FALLBACK;
    throw new OtpRequestError(serverError || fallback, resp.status);
  }
  if (resp.status === 500) {
    const fallback = channel === 'email' ? EMAIL_FAILURE_FALLBACK : SMS_FAILURE_FALLBACK;
    throw new OtpRequestError(fallback, resp.status);
  }
  throw new OtpRequestError(serverError || 'Failed to send code. Try again.', resp.status);
}