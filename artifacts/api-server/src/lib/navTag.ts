/**
 * Hands-free navigation tag (#voice-nav). The companion can set the car's
 * navigation herself: when the driver clearly wants to go somewhere, the model
 * starts its reply with `[NAVIGATE: <search query>]` on the first line. The
 * server strips the tag from the streamed text/TTS and emits a structured
 * SSE event (`type:"navigate"`) that the client geocodes and routes.
 */

/** Appended to the voice-chat system prompt. */
export const NAV_TAG_PROMPT = `

HANDS-FREE NAVIGATION: You can set the car's navigation yourself — NEVER tell the driver to type or enter a destination manually. When the driver clearly wants to go somewhere (they name a destination, ask you to take them somewhere, or accept a specific place you suggested), begin your reply with a machine tag as the very first thing:
[NAVIGATE: <text to search for>]
then continue with a short in-character confirmation of where you're headed. Make the search text specific — place name plus street, city, or area when known (e.g. [NAVIGATE: CVS Pharmacy Main Street Springfield]). The tag is stripped before your reply is spoken; never read it aloud or mention it. If you're still discussing options or the destination is ambiguous, ask a follow-up instead — no tag until the destination is clear.`;

const MAX_TAG_BUFFER = 200;
const TAG_RE = /^\s*\[\s*NAVIGATE\s*:\s*([^\]]+)\]/i;

export interface NavTagFilter {
  /** Feed a streamed delta; returns the text safe to emit/speak (may be ""). */
  feed(delta: string): string;
  /** Flush any held text at end of stream. */
  flush(): string;
  /** The extracted destination query, if a tag was seen. */
  readonly navigate: string | null;
}

/**
 * Streaming filter: holds back the start of the reply just long enough to
 * decide whether it opens with a [NAVIGATE: …] tag (tags can split across
 * deltas). Everything after the tag — or everything at all when there is no
 * tag — passes through untouched.
 */
export function createNavTagFilter(): NavTagFilter {
  let buf = "";
  let phase: "checking" | "tag" | "pass" = "checking";
  let navigate: string | null = null;
  // After a tag, eat the whitespace/newline that separates it from the
  // spoken confirmation — even when it arrives in a later delta.
  let trimNext = false;

  const passAll = (): string => {
    const out = buf;
    buf = "";
    phase = "pass";
    return out;
  };

  return {
    get navigate() {
      return navigate;
    },
    feed(delta: string): string {
      if (phase === "pass") {
        if (!trimNext) return delta;
        const out = delta.replace(/^[ \t\r\n]+/, "");
        if (out) trimNext = false;
        return out;
      }
      buf += delta;
      if (phase === "checking") {
        const lead = buf.replace(/^\s+/, "");
        if (!lead) return "";
        if (!lead.startsWith("[")) return passAll();
        phase = "tag";
      }
      const close = buf.indexOf("]");
      if (close === -1) {
        // No closing bracket yet — keep holding, but never forever.
        return buf.length > MAX_TAG_BUFFER ? passAll() : "";
      }
      const m = buf.match(TAG_RE);
      if (m) {
        navigate = m[1]!.trim();
        const rest = buf.slice(buf.indexOf("]") + 1).replace(/^[ \t\r\n]+/, "");
        buf = "";
        phase = "pass";
        trimNext = rest.length === 0;
        return rest;
      }
      // Bracketed but not our tag (e.g. "[sigh] fine…") — pass through as-is.
      return passAll();
    },
    flush(): string {
      // Stream ended while still holding — try one last tag match (reply was
      // ONLY the tag, e.g. confirmation got cut), else release what we held.
      if (phase !== "pass" && buf) {
        const m = buf.match(TAG_RE);
        if (m) {
          navigate = m[1]!.trim();
          const rest = buf.slice(buf.indexOf("]") + 1).replace(/^[ \t\r\n]+/, "");
          buf = "";
          phase = "pass";
          return rest;
        }
      }
      return passAll();
    },
  };
}

/**
 * Non-streaming variant for buffered replies (duo mode): strips a leading
 * tag from the full reply text.
 */
export function extractNavTag(reply: string): { text: string; navigate: string | null } {
  const m = reply.match(TAG_RE);
  if (!m) return { text: reply, navigate: null };
  return {
    text: reply.slice(reply.indexOf("]") + 1).replace(/^[ \t\r\n]+/, ""),
    navigate: m[1]!.trim(),
  };
}
