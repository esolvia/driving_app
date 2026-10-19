/**
 * Cat Ladies duo speech — splitDuoSegments contract.
 *
 * The duo pipeline gives each tagged line its own Murf voice:
 *   JAE: ...      → CATLADIES_DUO_VOICES.jae
 *   ADRIENNE: ... → CATLADIES_DUO_VOICES.adrienne
 * Untagged text (nav instructions, quips) defaults to Jae so plain
 * navigation lines always speak with a single consistent voice.
 */
import { describe, it, expect } from "vitest";
import { splitDuoSegments } from "./tts";
import { prettifyDuoText } from "./duoSpeech";
import { CATLADIES_DUO_VOICES } from "./voices";

const JAE = CATLADIES_DUO_VOICES.jae;
const ADRIENNE = CATLADIES_DUO_VOICES.adrienne;

describe("splitDuoSegments", () => {
  it("splits alternating tagged lines into per-speaker segments in order", () => {
    const segs = splitDuoSegments(
      "JAE: Left turn in half a mile.\nADRIENNE: Ooh and tell them the hairball thing!\nJAE: Merge first.",
    );
    expect(segs).toEqual([
      { voiceId: JAE, text: "Left turn in half a mile." },
      { voiceId: ADRIENNE, text: "Ooh and tell them the hairball thing!" },
      { voiceId: JAE, text: "Merge first." },
    ]);
  });

  it("merges consecutive lines from the same speaker into one segment", () => {
    const segs = splitDuoSegments("JAE: One.\nJAE: Two.\nADRIENNE: Three!");
    expect(segs).toEqual([
      { voiceId: JAE, text: "One. Two." },
      { voiceId: ADRIENNE, text: "Three!" },
    ]);
  });

  it("speaks untagged text as Jae (nav instructions path)", () => {
    expect(splitDuoSegments("Turn right onto Main Street.")).toEqual([
      { voiceId: JAE, text: "Turn right onto Main Street." },
    ]);
  });

  it("continues the current speaker for untagged continuation lines", () => {
    const segs = splitDuoSegments("ADRIENNE: Okay so—\nwait for it—\nJAE: Here we go.");
    expect(segs).toEqual([
      { voiceId: ADRIENNE, text: "Okay so— wait for it—" },
      { voiceId: JAE, text: "Here we go." },
    ]);
  });

  it("is case-insensitive on tags and skips blank/empty lines", () => {
    const segs = splitDuoSegments("\n  jae:   Hello.\n\nAdrienne: Hi!!\nJAE:\n");
    expect(segs).toEqual([
      { voiceId: JAE, text: "Hello." },
      { voiceId: ADRIENNE, text: "Hi!!" },
    ]);
  });

  it("returns no segments for empty input", () => {
    expect(splitDuoSegments("")).toEqual([]);
    expect(splitDuoSegments("   \n  ")).toEqual([]);
  });

  it("splits inline tags on a single line (quip path)", () => {
    const segs = splitDuoSegments("JAE: Nice merge. ADRIENNE: SO smooth! Like a cat.");
    expect(segs).toEqual([
      { voiceId: JAE, text: "Nice merge." },
      { voiceId: ADRIENNE, text: "SO smooth! Like a cat." },
    ]);
  });

  it("re-parses prettified display text identically", () => {
    const raw = "JAE: Left ahead. ADRIENNE: Ooh a cat cafe!";
    expect(splitDuoSegments(prettifyDuoText(raw))).toEqual(splitDuoSegments(raw));
  });
});

describe("prettifyDuoText", () => {
  it("formats tagged output as one clean line per speaker", () => {
    expect(prettifyDuoText("JAE: Left ahead. ADRIENNE: Ooh!\nJAE: Focus.")).toBe(
      "Jae: Left ahead.\nAdrienne: Ooh!\nJae: Focus.",
    );
  });

  it("leaves untagged text unchanged — no invented speaker prefix", () => {
    expect(prettifyDuoText("Turn right onto Main Street.")).toBe(
      "Turn right onto Main Street.",
    );
  });
});
