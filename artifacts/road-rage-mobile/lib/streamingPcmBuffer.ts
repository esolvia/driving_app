/**
 * Native-free PCM stream buffering primitives.
 *
 * Keeping this byte-level queue separate from expo-av lets Node tests prove
 * that slow, bursty streams preserve every PCM sample at segment boundaries.
 */
const SAMPLE_RATE = 24000;
export const STREAM_START_BYTES = SAMPLE_RATE * 2 * 0.35;
export const STREAM_MIN_SEGMENT_BYTES = SAMPLE_RATE * 2 * 1.2;
const STREAM_CUT_SEARCH_BYTES = SAMPLE_RATE * 2 * 0.3;

/**
 * Finds a sample-aligned, low-amplitude cut point near a segment's tail.
 * PCM16 samples are two bytes, so the returned offset is always even.
 */
export function findQuietCut(buf: Uint8Array): number {
  const end = buf.length - (buf.length % 2);
  const start = Math.max(2, end - STREAM_CUT_SEARCH_BYTES);
  let bestOff = end;
  let bestAmp = Infinity;
  for (let off = start; off + 1 < end; off += 2) {
    let value = buf[off]! | (buf[off + 1]! << 8);
    if (value >= 0x8000) value -= 0x10000;
    const amplitude = Math.abs(value);
    if (amplitude < bestAmp) {
      bestAmp = amplitude;
      bestOff = off + 2;
      if (amplitude === 0) break;
    }
  }
  return bestOff;
}

export class StreamingPcmBuffer {
  private chunks: Uint8Array[] = [];
  private queuedBytes = 0;
  private streamEnded = false;
  private notify: (() => void) | null = null;

  get byteLength(): number {
    return this.queuedBytes;
  }

  get isEmpty(): boolean {
    return this.queuedBytes === 0;
  }

  get ended(): boolean {
    return this.streamEnded;
  }

  add(bytes: Uint8Array): void {
    this.chunks.push(bytes);
    this.queuedBytes += bytes.length;
    this.notify?.();
  }

  end(): void {
    this.streamEnded = true;
    this.notify?.();
  }

  /** Re-check an external stop/interruption condition without adding bytes. */
  wake(): void {
    this.notify?.();
  }

  clear(): void {
    this.chunks = [];
    this.queuedBytes = 0;
    this.end();
  }

  async waitFor(condition: () => boolean): Promise<void> {
    while (!condition()) {
      await new Promise<void>((resolve) => {
        this.notify = resolve;
      });
      this.notify = null;
    }
  }

  /** Wait until playback can start, including an intentionally empty stream. */
  waitForStart(): Promise<void> {
    return this.waitFor(
      () => this.queuedBytes >= STREAM_START_BYTES || this.streamEnded,
    );
  }

  /** Drain the queue into one contiguous byte array. */
  drain(): Uint8Array {
    const out = new Uint8Array(this.queuedBytes);
    let offset = 0;
    for (const chunk of this.chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    this.chunks = [];
    this.queuedBytes = 0;
    return out;
  }

  /**
   * Takes a playable segment. Before end-of-stream, its remainder is retained
   * byte-for-byte for the next segment; after end(), even a short tail flushes.
   */
  takeSegment(): Uint8Array | null {
    if (this.queuedBytes === 0) return null;
    if (!this.streamEnded && this.queuedBytes < STREAM_MIN_SEGMENT_BYTES) {
      return null;
    }
    const all = this.drain();
    if (this.streamEnded) return all;
    const cut = findQuietCut(all);
    const segment = all.subarray(0, cut);
    const remainder = all.subarray(cut);
    if (remainder.length > 0) this.add(remainder);
    return segment.length > 0 ? segment : null;
  }
}