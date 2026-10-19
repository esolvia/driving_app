export type NamePreviewPhase = 'idle' | 'loading' | 'playing';

export interface NamePreviewState {
  name: string | null;
  phase: NamePreviewPhase;
}

interface PreviewPlayer {
  add(chunk: string): void;
  play(): Promise<unknown>;
  stop(): void;
}

type StreamNamePreview = (
  params: { text: string },
  onAudioChunk: (chunk: string) => void,
  onUnavailable?: () => void,
  signal?: AbortSignal,
) => Promise<void>;

interface ActivePreview {
  controller: AbortController;
  player: PreviewPlayer;
}

/**
 * Owns one name-preview request/player at a time. Starting a new preview
 * irreversibly cancels the old one, and identity checks keep stale promises
 * from playing audio or clearing the newer card's state.
 */
export class NameVoicePreviewController {
  private active: ActivePreview | null = null;

  constructor(
    private readonly stream: StreamNamePreview,
    private readonly createPlayer: () => PreviewPlayer,
    private readonly onState: (state: NamePreviewState) => void,
  ) {}

  preview(name: string): void {
    this.stopActive(false);

    const active: ActivePreview = {
      controller: new AbortController(),
      player: this.createPlayer(),
    };
    this.active = active;
    this.onState({ name, phase: 'loading' });

    void this.run(active, name);
  }

  stop(): void {
    this.stopActive(true);
  }

  dispose(): void {
    this.stopActive(false);
  }

  private stopActive(notify: boolean): void {
    const active = this.active;
    this.active = null;
    active?.controller.abort();
    active?.player.stop();
    if (notify) this.onState({ name: null, phase: 'idle' });
  }

  private async run(active: ActivePreview, name: string): Promise<void> {
    try {
      await this.stream(
        { text: `Hi, I'm ${name}.` },
        (chunk) => active.player.add(chunk),
        undefined,
        active.controller.signal,
      );
      if (this.active !== active) return;

      this.onState({ name, phase: 'playing' });
      await active.player.play();
    } catch {
      // Aborting a request is the expected result of choosing another name.
    } finally {
      if (this.active === active) {
        this.active = null;
        this.onState({ name: null, phase: 'idle' });
      }
    }
  }
}