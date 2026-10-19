/**
 * Cat Ladies duo speech — pure text parsing (no TTS dependencies).
 *
 * The catladies persona prompt requires every line to be tagged
 * "JAE:" or "ADRIENNE:". These helpers turn that raw model output into:
 *   • speaker turns   → parseDuoTurns   (drives per-speaker TTS voices)
 *   • display text    → prettifyDuoText (clean "Jae: … / Adrienne: …" lines
 *                       for chat bubbles, quips, and sample quotes)
 *
 * Tags are matched ANYWHERE in the text (not just line starts) and
 * case-insensitively, because quips come back as one or two sentences on a
 * single line ("JAE: hi ADRIENNE: hello"). Untagged text belongs to the
 * current speaker; text before the first tag defaults to Jae.
 */

export type DuoSpeaker = "jae" | "adrienne";
export type DuoTurn = { speaker: DuoSpeaker; text: string };

const TAG_RE = /\b(JAE|ADRIENNE)\s*:\s*/gi;

/** Split raw duo text into ordered speaker turns; adjacent same-speaker turns merge. */
export function parseDuoTurns(text: string): DuoTurn[] {
  const turns: DuoTurn[] = [];
  const push = (speaker: DuoSpeaker, raw: string) => {
    const t = raw.replace(/\s+/g, " ").trim();
    if (!t) return;
    const prev = turns[turns.length - 1];
    if (prev && prev.speaker === speaker) prev.text += " " + t;
    else turns.push({ speaker, text: t });
  };
  const re = new RegExp(TAG_RE.source, "gi");
  let current: DuoSpeaker = "jae";
  let lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    push(current, text.slice(lastIndex, m.index));
    current = m[1]!.toUpperCase() === "JAE" ? "jae" : "adrienne";
    lastIndex = re.lastIndex;
  }
  push(current, text.slice(lastIndex));
  return turns;
}

/** True when the text contains at least one JAE:/ADRIENNE: speaker tag. */
export function hasDuoTags(text: string): boolean {
  return new RegExp(TAG_RE.source, "i").test(text);
}

const DISPLAY_NAMES: Record<DuoSpeaker, string> = { jae: "Jae", adrienne: "Adrienne" };

/**
 * Clean the raw tagged model output for display: one line per speaker turn,
 * "Jae: …" / "Adrienne: …". Untagged text (plain nav lines) is returned
 * unchanged — no invented speaker prefix.
 */
export function prettifyDuoText(text: string): string {
  if (!hasDuoTags(text)) return text.trim();
  return parseDuoTurns(text)
    .map((t) => `${DISPLAY_NAMES[t.speaker]}: ${t.text}`)
    .join("\n");
}
