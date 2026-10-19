import { describe, expect, it } from "vitest";
import { createNavTagFilter, extractNavTag } from "./navTag";

describe("createNavTagFilter", () => {
  it("passes plain replies through untouched", () => {
    const f = createNavTagFilter();
    expect(f.feed("Hey, ") + f.feed("how's it going?") + f.flush()).toBe(
      "Hey, how's it going?",
    );
    expect(f.navigate).toBeNull();
  });

  it("extracts a leading tag and strips it from output", () => {
    const f = createNavTagFilter();
    const out = f.feed("[NAVIGATE: CVS Main Street]\nYou got it — CVS, let's roll.") + f.flush();
    expect(f.navigate).toBe("CVS Main Street");
    expect(out).toBe("You got it — CVS, let's roll.");
  });

  it("handles a tag split across many small deltas", () => {
    const f = createNavTagFilter();
    let out = "";
    for (const d of ["[NAV", "IGATE: Star", "bucks on 5th]", " On ", "our way!"]) out += f.feed(d);
    out += f.flush();
    expect(f.navigate).toBe("Starbucks on 5th");
    expect(out).toBe("On our way!");
  });

  it("passes through bracketed text that is not a NAVIGATE tag", () => {
    const f = createNavTagFilter();
    const out = f.feed("[sighs] fine, whatever.") + f.flush();
    expect(f.navigate).toBeNull();
    expect(out).toBe("[sighs] fine, whatever.");
  });

  it("gives up holding when no closing bracket ever arrives", () => {
    const f = createNavTagFilter();
    const long = "[NAVIGATE: " + "x".repeat(300);
    expect(f.feed(long)).toBe(long);
    expect(f.navigate).toBeNull();
  });

  it("catches a tag-only reply at flush", () => {
    const f = createNavTagFilter();
    expect(f.feed("[NAVIGATE: home")).toBe("");
    // stream cut before "]" — flush releases held text as-is
    expect(f.flush()).toBe("[NAVIGATE: home");
  });

  it("is case-insensitive and whitespace-tolerant", () => {
    const f = createNavTagFilter();
    const out = f.feed("  [ navigate : Joe's Diner ] Buckle up.") + f.flush();
    expect(f.navigate).toBe("Joe's Diner");
    expect(out).toBe("Buckle up.");
  });
});

describe("extractNavTag", () => {
  it("strips a leading tag from a buffered duo reply", () => {
    const r = extractNavTag("[NAVIGATE: the pier]JAE: Beach day!\nADRIENNE: Finally.");
    expect(r.navigate).toBe("the pier");
    expect(r.text).toBe("JAE: Beach day!\nADRIENNE: Finally.");
  });

  it("returns text unchanged when no tag", () => {
    const r = extractNavTag("JAE: hello");
    expect(r.navigate).toBeNull();
    expect(r.text).toBe("JAE: hello");
  });
});
