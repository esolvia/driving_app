/**
 * LiveAvatar client: the server owns the avatar session and audio pipeline;
 * the app only starts/stops sessions, requests speech, and shows the video
 * via the server's /avatar/viewer page.
 */
const API_BASE = `${process.env.EXPO_PUBLIC_API_SCHEME || 'https'}://${process.env.EXPO_PUBLIC_DOMAIN}/api`;

export interface AvatarSession {
  sessionId: string;
  viewerUrl: string;
}

export async function createAvatarSession(avatarId?: string): Promise<AvatarSession> {
  const res = await fetch(`${API_BASE}/avatar/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(avatarId ? { avatarId } : {}),
  });
  if (!res.ok) throw new Error(`avatar session failed: ${res.status}`);
  const data = (await res.json()) as {
    sessionId: string;
    livekitUrl: string;
    livekitToken: string;
  };
  const viewerUrl =
    `${API_BASE}/avatar/viewer?url=${encodeURIComponent(data.livekitUrl)}` +
    `&token=${encodeURIComponent(data.livekitToken)}` +
    (avatarId ? `&avatarId=${encodeURIComponent(avatarId)}` : '');
  return { sessionId: data.sessionId, viewerUrl };
}

export async function speakAvatarLine(
  sessionId: string,
  text: string,
  voice?: string,
): Promise<void> {
  const res = await fetch(`${API_BASE}/avatar/speak`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, text, voice }),
  });
  if (!res.ok) throw new Error(`avatar speak failed: ${res.status}`);
}

/** Ask the server whether a session is still alive (expired sessions vanish). */
export async function getAvatarStatus(sessionId: string): Promise<boolean> {
  const res = await fetch(`${API_BASE}/avatar/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId }),
  });
  if (!res.ok) throw new Error(`avatar status failed: ${res.status}`);
  const data = (await res.json()) as { alive?: boolean };
  return data.alive === true;
}
export async function stopAvatarSession(sessionId: string): Promise<void> {
  await fetch(`${API_BASE}/avatar/stop`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId }),
  }).catch(() => {});
}
