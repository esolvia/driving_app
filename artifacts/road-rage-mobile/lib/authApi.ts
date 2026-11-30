/**
 * Authenticated API helpers.
 * Use these for routes that require a Clerk Bearer token.
 */

function base(): string {
  return `${process.env.EXPO_PUBLIC_API_SCHEME || 'https'}://${process.env.EXPO_PUBLIC_DOMAIN}`;
}

function headers(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
}

export async function apiGet(path: string, token: string): Promise<any> {
  const res = await fetch(`${base()}${path}`, { headers: headers(token) });
  if (!res.ok) throw new Error(`GET ${path} failed: ${res.status}`);
  return res.json();
}

export async function apiPost(path: string, token: string, body?: unknown): Promise<any> {
  const res = await fetch(`${base()}${path}`, {
    method: 'POST',
    headers: headers(token),
    body: body != null ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error ?? `POST ${path} failed: ${res.status}`);
  }
  return res.json();
}

export async function apiPut(path: string, token: string, body?: unknown): Promise<any> {
  const res = await fetch(`${base()}${path}`, {
    method: 'PUT',
    headers: headers(token),
    body: body != null ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`PUT ${path} failed: ${res.status}`);
  return res.json();
}

export async function apiDelete(path: string, token: string): Promise<any> {
  const res = await fetch(`${base()}${path}`, {
    method: 'DELETE',
    headers: headers(token),
  });
  if (!res.ok) throw new Error(`DELETE ${path} failed: ${res.status}`);
  return res.json();
}
