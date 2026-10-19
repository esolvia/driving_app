/**
 * Test stub for `expo/fetch`, aliased in vitest.config.ts so the real mobile
 * client module (rageApi.ts) can be imported and exercised inside api-server
 * tests. Records every call and serves a canned SSE response.
 */

export interface RecordedCall {
  url: string;
  init?: { method?: string; headers?: Record<string, string>; body?: string };
}

export const calls: RecordedCall[] = [];

/** SSE body served for the next fetch; tests may override before calling. */
export let nextSseEvents: Array<Record<string, unknown>> = [];

export function setNextSseEvents(events: Array<Record<string, unknown>>): void {
  nextSseEvents = events;
}

export function resetCalls(): void {
  calls.length = 0;
}

export async function fetch(
  url: string,
  init?: RecordedCall["init"],
): Promise<{ ok: boolean; status: number; body: ReadableStream<Uint8Array> }> {
  calls.push({ url, init });
  const payload = nextSseEvents
    .map((evt) => `data: ${JSON.stringify(evt)}\n\n`)
    .join("");
  const bytes = new TextEncoder().encode(payload);
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
  return { ok: true, status: 200, body };
}
