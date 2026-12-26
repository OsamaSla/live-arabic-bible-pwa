import { afterEach, describe, expect, it, vi } from 'vitest';
import { ServerSttFallback } from '../src/rooms/ServerSttFallback';
import type { SttProvider, SttStream, SttStreamOptions } from '../src/providers/types';

const SAMPLE_RATE = 16000;
const FRAME = 320; // 20 ms @ 16 kHz

const SPEECH = Int16Array.from({ length: FRAME }, (_, i) =>
  Math.round(4000 * Math.sin((2 * Math.PI * 220 * i) / SAMPLE_RATE)),
);
const SILENCE = new Int16Array(FRAME);

interface OpenedStream {
  options: SttStreamOptions;
  pushed: Int16Array[];
  ended: boolean;
}

class FakeSttProvider implements SttProvider {
  readonly name = 'fake';
  readonly streaming = false;
  readonly opened: OpenedStream[] = [];
  failNextOpen = false;

  async openStream(options: SttStreamOptions): Promise<SttStream> {
    if (this.failNextOpen) {
      this.failNextOpen = false;
      throw new Error('open failed');
    }
    const entry: OpenedStream = { options, pushed: [], ended: false };
    this.opened.push(entry);
    return {
      pushAudio: (pcm: Int16Array) => {
        entry.pushed.push(pcm);
      },
      end: async () => {
        entry.ended = true;
      },
    };
  }
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

function setup(timeoutMs = 1000) {
  const provider = new FakeSttProvider();
  const onFinal = vi.fn();
  const onError = vi.fn();
  const onActivate = vi.fn();
  const fallback = new ServerSttFallback({
    provider,
    language: 'en',
    timeoutMs,
    onFinal,
    onError,
    onActivate,
  });
  return { provider, onFinal, onError, onActivate, fallback };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('ServerSttFallback', () => {
  it('activates after speech without browser transcripts and feeds buffered audio', async () => {
    vi.useFakeTimers();
    const { provider, onFinal, onError, onActivate, fallback } = setup();

    fallback.pushAudio(SILENCE);
    vi.advanceTimersByTime(2000);
    await flushMicrotasks();
    expect(onActivate).not.toHaveBeenCalled();
    expect(provider.opened).toHaveLength(0);

    fallback.pushAudio(SPEECH);
    expect(fallback.isActive).toBe(false);
    vi.advanceTimersByTime(999);
    expect(fallback.isActive).toBe(false);
    vi.advanceTimersByTime(1);
    expect(fallback.isActive).toBe(true);
    expect(onActivate).toHaveBeenCalledTimes(1);
    expect(onActivate).toHaveBeenCalledWith('timeout');

    await flushMicrotasks();
    expect(provider.opened).toHaveLength(1);
    const stream = provider.opened[0]!;
    expect(stream.options.language).toBe('en');
    expect(stream.options.sampleRate).toBe(SAMPLE_RATE);
    // Buffered silence + speech from before activation are replayed first.
    expect(stream.pushed).toHaveLength(2);

    fallback.pushAudio(SPEECH);
    expect(stream.pushed).toHaveLength(3);

    stream.options.onFinal({ text: 'hello', language: 'en' });
    expect(onFinal).toHaveBeenCalledWith('hello', 'en');

    const failure = new Error('transcription failed');
    stream.options.onError(failure);
    expect(onError).toHaveBeenCalledWith(failure);

    await fallback.stop();
    expect(stream.ended).toBe(true);
  });

  it('clears the timer and buffered audio when the browser produces a final transcript', async () => {
    vi.useFakeTimers();
    const { provider, onActivate, fallback } = setup();

    fallback.pushAudio(SPEECH);
    vi.advanceTimersByTime(900);
    fallback.recordBrowserTranscript();
    vi.advanceTimersByTime(5000);
    expect(fallback.isActive).toBe(false);
    expect(onActivate).not.toHaveBeenCalled();

    fallback.pushAudio(SPEECH);
    vi.advanceTimersByTime(1000);
    await flushMicrotasks();
    expect(provider.opened).toHaveLength(1);
    // The pre-transcript speech was already captioned by Web Speech.
    expect(provider.opened[0]!.pushed).toHaveLength(1);
  });

  it('resets the timer on interim activity but keeps in-progress audio buffered', async () => {
    vi.useFakeTimers();
    const { provider, fallback } = setup();

    fallback.pushAudio(SPEECH);
    vi.advanceTimersByTime(900);
    fallback.recordBrowserActivity();
    vi.advanceTimersByTime(5000);
    expect(fallback.isActive).toBe(false);

    fallback.pushAudio(SPEECH);
    vi.advanceTimersByTime(1000);
    await flushMicrotasks();
    expect(fallback.isActive).toBe(true);
    expect(provider.opened[0]!.pushed).toHaveLength(2);
  });

  it('activates immediately on a browser error and stays active despite late transcripts', async () => {
    vi.useFakeTimers();
    const { provider, onFinal, onActivate, fallback } = setup();

    fallback.activateFromError();
    fallback.activateFromError();
    expect(fallback.isActive).toBe(true);
    expect(onActivate).toHaveBeenCalledTimes(1);
    expect(onActivate).toHaveBeenCalledWith('error');

    await flushMicrotasks();
    expect(provider.opened).toHaveLength(1);
    fallback.recordBrowserTranscript();
    expect(fallback.isActive).toBe(true);
    provider.opened[0]!.options.onFinal({ text: 'from relay' });
    expect(onFinal).toHaveBeenCalledWith('from relay', undefined);
  });

  it('restarts the stream on language change and ignores old stream callbacks', async () => {
    vi.useFakeTimers();
    const { provider, onFinal, fallback } = setup();

    fallback.activateFromError();
    await flushMicrotasks();
    const first = provider.opened[0]!;

    fallback.setLanguage('ar');
    expect(first.ended).toBe(true);
    await flushMicrotasks();
    expect(provider.opened).toHaveLength(2);
    const second = provider.opened[1]!;
    expect(second.options.language).toBe('ar');

    first.options.onFinal({ text: 'stale' });
    expect(onFinal).not.toHaveBeenCalled();
    second.options.onFinal({ text: 'جديد', language: 'ar' });
    expect(onFinal).toHaveBeenCalledWith('جديد', 'ar');
  });

  it('reports provider open failures and retries after later speech', async () => {
    vi.useFakeTimers();
    const { provider, onError, fallback } = setup();
    provider.failNextOpen = true;

    fallback.pushAudio(SPEECH);
    vi.advanceTimersByTime(1000);
    await flushMicrotasks();
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'open failed' }));
    expect(fallback.isActive).toBe(false);
    expect(provider.opened).toHaveLength(0);

    fallback.pushAudio(SPEECH);
    vi.advanceTimersByTime(1000);
    await flushMicrotasks();
    expect(fallback.isActive).toBe(true);
    expect(provider.opened).toHaveLength(1);
  });
});
