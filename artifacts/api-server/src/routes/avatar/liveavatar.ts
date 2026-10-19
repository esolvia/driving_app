/**
 * LiveAvatar LITE-mode routes. The server owns the whole avatar session:
 * it creates/starts sessions, holds the command WebSocket, runs OpenAI TTS
 * (pcm16 @ 24kHz — exactly LiveAvatar's required format), and streams the
 * audio to the avatar. The client only ever receives LiveKit video
 * credentials; the LiveAvatar API key never leaves this process.
 */
import fs from "node:fs";
import path from "node:path";
import { Router, type IRouter } from "express";
import {
  CreateAvatarSessionBody,
  GetAvatarStatusBody,
  SpeakAvatarLineBody,
  StopAvatarSessionBody,
} from "@workspace/api-zod";
import { openai } from "@workspace/integrations-openai-ai-server";
import { QUALITY, SLOW_TRIGGER, FAST_TRIGGER } from "./adaptive-quality.js";
import { renderViewerHtml } from "./viewer-html.js";

const router: IRouter = Router();

const LIVEAVATAR_API = "https://api.liveavatar.com/v1";
/** "Ann Therapist" — a calm-looking woman, which makes the yelling funnier. */
// Anastasia in Black Suit (Portrait) — shot on a pure black background so she
// blends into the app's dark UI (Ann Therapist sat in a bright living room).
const AVATAR_ID = "649e4023-7e82-4a01-af90-4476d75df75d";
const SANDBOX_AVATAR_ID = "dd73ea75-1218-4ef3-92ce-606d5f7fbc0a";
/** Anastasia's official idle loop (animated webp, black bg) — instant placeholder. */
const IDLE_LOOP_URL =
  "https://files2.heygen.ai/avatar/v3/fe78bf59639d4eb2ade0cde74cee984b_55790/preview_talk_1.webp";

const KEY = () => {
  const key = process.env.LIVEAVATAR_API_KEY;
  if (!key) throw new Error("LIVEAVATAR_API_KEY is not configured");
  return key;
};

const BYTES_PER_SEC = 48_000; // 24kHz * 16-bit mono
const FIRST_CHUNK = Math.floor(BYTES_PER_SEC * 0.6);
const NEXT_CHUNK = BYTES_PER_SEC;

interface AvatarSession {
  sessionToken: string;
  ws: WebSocket;
  connected: Promise<void>;
  speakChain: Promise<void>;
  keepAlive: ReturnType<typeof setInterval>;
  /** Resolvers waiting for LiveAvatar's `agent.speak_ended`, keyed by event_id. */
  speakEndedWaiters: Map<string, () => void>;
}

const sessions = new Map<string, AvatarSession>();

/**
 * Exposed only for unit tests — do not import in production code.
 * Allows tests to inject and remove fake sessions without spinning up a real
 * LiveAvatar connection.
 */
export { sessions as _sessionsForTest };

/**
 * Session tokens are persisted to disk so that a server restart doesn't
 * orphan remote LiveAvatar sessions (which keep billing until they expire).
 * On startup we DELETE any sessions left over from a previous process.
 */
const SESSIONS_FILE = path.join(
  process.env.AVATAR_SESSIONS_DIR ?? "/tmp",
  "liveavatar-sessions.json",
);
function cleanupSession(id: string): void {
  const s = sessions.get(id);
  if (!s) return;
  sessions.delete(id);
  clearInterval(s.keepAlive);
  // release anyone waiting on playback-complete — the session is gone
  for (const resolve of s.speakEndedWaiters.values()) resolve();
  s.speakEndedWaiters.clear();
  try {
    s.ws.close();
  } catch {
    // already closed
  }
}

/** Create + start a LITE session and connect the command WebSocket. */
router.post("/avatar/session", async (req, res) => {
  const parsed = CreateAvatarSessionBody.safeParse(req.body);
  const sandbox = parsed.success ? (parsed.data.sandbox ?? false) : false;
  const requestedAvatarId = parsed.success ? parsed.data.avatarId : undefined;
  try {
    const tokenRes = await fetch(`${LIVEAVATAR_API}/sessions/token`, {
      method: "POST",
      headers: { "X-API-KEY": KEY(), "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "LITE",
        avatar_id: sandbox ? SANDBOX_AVATAR_ID : (requestedAvatarId ?? AVATAR_ID),
        is_sandbox: sandbox,
      }),
    });
    if (!tokenRes.ok) {
      const text = await tokenRes.text();
      req.log.error({ status: tokenRes.status, text }, "liveavatar token failed");
      res.status(502).json({ error: `LiveAvatar token error ${tokenRes.status}` });
      return;
    }
    const tokenData = (await tokenRes.json()) as {
      data: { session_id: string; session_token: string };
    };
    const { session_id, session_token } = tokenData.data;

    // Persist immediately: if we crash anywhere past this point, the
    // startup sweep can still DELETE the remote session.
    persistSession(session_id, session_token);

    const startRes = await fetch(`${LIVEAVATAR_API}/sessions/start`, {
      method: "POST",
      headers: { Authorization: `Bearer ${session_token}` },
    });
    if (!startRes.ok) {
      const text = await startRes.text();
      req.log.error({ status: startRes.status, text }, "liveavatar start failed");
      res.status(502).json({ error: `LiveAvatar start error ${startRes.status}` });
      return;
    }
    const startData = (await startRes.json()) as {
      data: { livekit_url: string; livekit_client_token: string; ws_url: string };
    };
    const { livekit_url, livekit_client_token, ws_url } = startData.data;

    // Connect the command WebSocket and wait for "connected" state.
    const ws = new WebSocket(ws_url);
    const connected = new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error("avatar ws connect timeout")),
        20_000,
      );
      ws.addEventListener("message", (evt) => {
        try {
          const msg = JSON.parse(String(evt.data)) as {
            type?: string;
            state?: string;
          };
          if (msg.type === "session.state_updated" && msg.state === "connected") {
            clearTimeout(timeout);
            resolve();
          }
        } catch {
          // ignore non-JSON frames
        }
      });
      ws.addEventListener("error", () => {
        clearTimeout(timeout);
        reject(new Error("avatar ws error"));
      });
    });
    ws.addEventListener("close", () => cleanupSession(session_id));

    // Dispatch playback-complete events to whoever is waiting on them.
    ws.addEventListener("message", (evt) => {
      try {
        const msg = JSON.parse(String(evt.data)) as {
          type?: string;
          event_id?: string;
        };
        if (msg.type === "agent.speak_ended" && msg.event_id) {
          const s = sessions.get(session_id);
          const resolve = s?.speakEndedWaiters.get(msg.event_id);
          if (s && resolve) {
            s.speakEndedWaiters.delete(msg.event_id);
            resolve();
          }
        }
      } catch {
        // ignore non-JSON frames
      }
    });

    const keepAlive = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({
            type: "session.keep_alive",
            event_id: `keepalive-${Date.now()}`,
          }),
        );
      }
    }, 120_000);

    sessions.set(session_id, {
      sessionToken: session_token,
      ws,
      connected,
      speakChain: Promise.resolve(),
      keepAlive,
      speakEndedWaiters: new Map(),
    });

    // Don't report success until the command channel is live; otherwise
    // tear everything down (including the remote session, which bills).
    try {
      await connected;
    } catch (err) {
      cleanupSession(session_id);
      if (await deleteRemoteSession(session_token)) {
        unpersistSession(session_id);
      }
      req.log.error({ err }, "avatar ws never connected");
      res.status(502).json({ error: "avatar connection failed" });
      return;
    }

    res.json({
      sessionId: session_id,
      livekitUrl: livekit_url,
      livekitToken: livekit_client_token,
    });
  } catch (err) {
    req.log.error({ err }, "avatar session failed");
    res.status(500).json({ error: "avatar session failed" });
  }
});

/** Run OpenAI TTS for a line and stream the pcm16 chunks to the avatar. */
async function speakLine(
  session: AvatarSession,
  text: string,
  voice: string,
): Promise<void> {
  await session.connected;
  const stream = await openai.chat.completions.create({
    model: "gpt-audio",
    modalities: ["text", "audio"],
    audio: { voice: voice as "alloy", format: "pcm16" },
    messages: [
      {
        role: "system",
        content:
          "You are a text-to-speech engine voicing an angry, contemptuous navigator character in a mature-rated comedy app. Speak the user's text verbatim, exactly as written including any profanity, with a furious, exasperated delivery. Output only the spoken text, nothing else.",
      },
      { role: "user", content: `Repeat the following text verbatim: ${text}` },
    ],
    stream: true,
  });

  const eventId = `speak-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  let buffer = Buffer.alloc(0);
  let first = true;
  let totalBytes = 0;

  const flush = (target: number) => {
    while (buffer.length >= target) {
      const chunk = buffer.subarray(0, target);
      buffer = buffer.subarray(target);
      session.ws.send(
        JSON.stringify({
          type: "agent.speak",
          event_id: eventId,
          audio: chunk.toString("base64"),
        }),
      );
      first = false;
      target = NEXT_CHUNK;
    }
  };

  for await (const chunk of stream) {
    const delta = chunk.choices?.[0]?.delta as
      | { audio?: { data?: string } }
      | undefined;
    if (delta?.audio?.data) {
      const bytes = Buffer.from(delta.audio.data, "base64");
      totalBytes += bytes.length;
      buffer = Buffer.concat([buffer, bytes]);
      flush(first ? FIRST_CHUNK : NEXT_CHUNK);
    }
  }
  if (buffer.length > 0) {
    session.ws.send(
      JSON.stringify({
        type: "agent.speak",
        event_id: eventId,
        audio: buffer.toString("base64"),
      }),
    );
  }
  session.ws.send(JSON.stringify({ type: "agent.speak_end", event_id: eventId }));

  // Hold the request open until LiveAvatar reports playback finished
  // (`agent.speak_ended` with our event_id), so the client can reopen its
  // mic exactly when she stops talking. Safety net: audio duration + 5s.
  const durationMs = Math.ceil((totalBytes / BYTES_PER_SEC) * 1000);
  await new Promise<void>((resolve) => {
    const timeout = setTimeout(() => {
      session.speakEndedWaiters.delete(eventId);
      resolve();
    }, durationMs + 5_000);
    session.speakEndedWaiters.set(eventId, () => {
      clearTimeout(timeout);
      resolve();
    });
  });
}

router.post("/avatar/speak", async (req, res) => {
  const parsed = SpeakAvatarLineBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { sessionId, text, voice } = parsed.data;
  const session = sessions.get(parsed.data.sessionId);
  if (!session) {
    res.status(404).json({ error: "no such avatar session" });
    return;
  }
  try {
    // Serialize speaks per session so insults don't talk over each other.
    session.speakChain = session.speakChain
      .catch(() => {})
      .then(() => speakLine(session, text, voice ?? "ash"));
    await session.speakChain;
    res.json({ ok: true });
  } catch (err) {
    req.log.error({ err }, "avatar speak failed");
    res.status(500).json({ error: "avatar speak failed" });
  }
});

/** Liveness check so the client can detect an expired/dead session. */
router.post("/avatar/status", (req, res) => {
  const parsed = GetAvatarStatusBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const session = sessions.get(parsed.data.sessionId);
  const alive =
    session !== undefined && session.ws.readyState === WebSocket.OPEN;
  res.json({ alive });
});

/** Stop a session: delete it remotely (stops billing) and clean up locally. */
router.post("/avatar/stop", async (req, res) => {
  const parsed = StopAvatarSessionBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const session = sessions.get(parsed.data.sessionId);
  if (session) {
    const deleted = await deleteRemoteSession(session.sessionToken);
    if (deleted) {
      unpersistSession(parsed.data.sessionId);
    } else {
      req.log.warn(
        { sessionId: parsed.data.sessionId },
        "avatar session delete failed; will retry on next startup sweep",
      );
    }
    cleanupSession(parsed.data.sessionId);
  }
  res.json({ ok: true });
});

/**
 * Minimal LiveKit viewer page, loaded inside a WebView/iframe on the client.
 * Subscribes to the avatar's video+audio tracks and fills the viewport.
 * HTML is generated by viewer-html.ts (imported above) so the test suite
 * can validate the real markup without duplicating it.
 */
router.get("/avatar/viewer", (req, res) => {
  const url = String(req.query.url ?? "");
  const token = String(req.query.token ?? "");
  const avatarId = req.query.avatarId ? String(req.query.avatarId) : "";
  res.setHeader("Content-Type", "text/html");
  res.send(renderViewerHtml({ url, token, avatarId }));
});

// Run the sweep once at module load (server startup). Failures are retained
// in the file so the next restart tries again.
void sweepOrphanedSessions();
export default router;

/** Delete any sessions a previous process created but never stopped. */
export async function sweepOrphanedSessions(): Promise<void> {
  const persisted = readPersistedSessions();
  const ids = Object.keys(persisted).filter((id) => !sessions.has(id));
  if (ids.length === 0) return;
  console.info(`sweeping ${ids.length} orphaned avatar session(s)`);
  for (const id of ids) {
    const done = await deleteRemoteSession(persisted[id]);
    if (done) unpersistSession(id);
  }
}

function readPersistedSessions(): PersistedSessions {
  try {
    const raw = fs.readFileSync(SESSIONS_FILE, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as PersistedSessions;
    }
  } catch {
    // missing or corrupt file — treat as empty
  }
  return {};
}

function persistSession(sessionId: string, sessionToken: string): void {
  const data = readPersistedSessions();
  data[sessionId] = sessionToken;
  writePersistedSessions(data);
}

function unpersistSession(sessionId: string): void {
  const data = readPersistedSessions();
  if (sessionId in data) {
    delete data[sessionId];
    writePersistedSessions(data);
  }
}

async function deleteRemoteSession(sessionToken: string): Promise<boolean> {
  try {
    const res = await fetch(`${LIVEAVATAR_API}/sessions`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${sessionToken}` },
    });
    // 4xx means the session is already gone/expired — safe to forget it.
    return res.ok || (res.status >= 400 && res.status < 500);
  } catch {
    return false;
  }
}

function writePersistedSessions(data: PersistedSessions): void {
  try {
    fs.mkdirSync(path.dirname(SESSIONS_FILE), { recursive: true });
    const tmp = `${SESSIONS_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, SESSIONS_FILE);
  } catch (err) {
    console.error("failed to persist avatar sessions", err);
  }
}

type PersistedSessions = Record<string, string>; // session_id -> session_token
