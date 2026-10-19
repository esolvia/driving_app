// @vitest-environment jsdom
import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatPanel } from "../components/ChatPanel";

const testHarness = vi.hoisted(() => ({
  voiceEnabled: false,
  playback: {
    state: "idle",
    init: vi.fn(),
    clear: vi.fn(),
    signalComplete: vi.fn(),
    pushAudio: vi.fn(),
  },
  recorder: {
    state: "idle",
    startRecording: vi.fn(),
    stopRecording: vi.fn(),
  },
}));

vi.mock("@/lib/store", () => ({
  useAppStore: () => ({
    rageLevel: 1,
    voice: "default",
    voiceEnabled: testHarness.voiceEnabled,
    setVoiceEnabled: (enabled: boolean) => {
      testHarness.voiceEnabled = enabled;
    },
  }),
}));

vi.mock("@workspace/integrations-openai-ai-react", () => ({
  useVoiceRecorder: () => testHarness.recorder,
  useAudioPlayback: () => testHarness.playback,
}));

vi.mock("@workspace/api-client-react", () => ({
  useGenerateRageQuip: () => ({
    mutateAsync: vi.fn().mockResolvedValue(null),
  }),
}));

let root: Root | undefined;
let container: HTMLDivElement | undefined;

async function renderChatPanel(currentEvent: "idle" | "arrival") {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);

  await rerenderChatPanel(currentEvent);
  return container;
}

async function rerenderChatPanel(currentEvent: "idle" | "arrival") {
  await act(async () => {
    root?.render(
      <ChatPanel
        currentEvent={currentEvent}
        context="test route"
        damageReport="Three wrong turns and a shameful fast-food stop."
      />,
    );
  });
}

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  container?.remove();
  root = undefined;
  container = undefined;
  testHarness.voiceEnabled = false;
  testHarness.recorder.state = "idle";
  testHarness.recorder.startRecording.mockReset();
  testHarness.recorder.stopRecording.mockReset();
  testHarness.playback.init.mockReset();
  testHarness.playback.clear.mockReset();
  testHarness.playback.signalComplete.mockReset();
  testHarness.playback.pushAudio.mockReset();
  vi.restoreAllMocks();
});

describe("ChatPanel Damage Report", () => {
  it("does not show a Damage Report before arrival even when one is available", async () => {
    const panel = await renderChatPanel("idle");

    expect(panel.textContent).not.toContain("Damage Report");
    expect(panel.textContent).not.toContain("Three wrong turns and a shameful fast-food stop.");
  });

  it("shows the Damage Report when the driver arrives", async () => {
    const panel = await renderChatPanel("arrival");

    expect(panel.textContent).toContain("Damage Report");
    expect(panel.textContent).toContain("Three wrong turns and a shameful fast-food stop.");
  });
});

describe("ChatPanel voice-reply muting", () => {
  it("clears buffered voice-reply audio and ignores later chunks after muting", async () => {
    testHarness.voiceEnabled = true;
    testHarness.recorder.state = "recording";
    testHarness.recorder.stopRecording.mockResolvedValue(new Blob(["voice message"]));

    let streamController!: ReadableStreamDefaultController<Uint8Array>;
    const responseStarted = new Promise<void>((resolve) => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockImplementation(async () => {
          resolve();
          return new Response(
            new ReadableStream({
              start(controller) {
                streamController = controller;
              },
            }),
            { status: 200 },
          );
        }),
      );
    });

    const panel = await renderChatPanel("idle");
    const voiceButton = panel.querySelectorAll("button")[2];

    await act(async () => {
      voiceButton.click();
      await responseStarted;
    });

    await act(async () => {
      streamController.enqueue(
        new TextEncoder().encode('data: {"type":"audio","data":"buffered-audio"}\n\n'),
      );
      await Promise.resolve();
    });
    expect(testHarness.playback.pushAudio).toHaveBeenCalledWith("buffered-audio");

    const clearsBeforeMute = testHarness.playback.clear.mock.calls.length;
    const muteButton = panel.querySelector<HTMLButtonElement>('button[title="Mute navigator"]');
    expect(muteButton).not.toBeNull();
    muteButton?.click();
    await rerenderChatPanel("idle");

    expect(testHarness.playback.clear).toHaveBeenCalledTimes(clearsBeforeMute + 1);

    const pushesAfterMute = testHarness.playback.pushAudio.mock.calls.length;
    await act(async () => {
      streamController.enqueue(
        new TextEncoder().encode('data: {"type":"audio","data":"post-mute-audio"}\n\n'),
      );
      await Promise.resolve();
    });
    expect(testHarness.playback.pushAudio).toHaveBeenCalledTimes(pushesAfterMute);
    expect(testHarness.playback.pushAudio).not.toHaveBeenCalledWith("post-mute-audio");

    await act(async () => {
      streamController.close();
      await Promise.resolve();
    });
  });
});