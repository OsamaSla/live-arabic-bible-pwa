import { describe, expect, it } from 'vitest';
import type { CaptionEvent, SessionSettings, TargetDialect, TargetLang } from '@assembly/shared';
import { TranslationPipeline } from '../src/pipeline/TranslationPipeline';
import type {
  SttProvider,
  SttStream,
  SttStreamOptions,
  TranslateInput,
  TranslatorProvider,
  TtsInput,
  TtsProvider,
} from '../src/providers/types';

class FakeStt implements SttProvider {
  readonly name = 'fake-stt';
  readonly streaming = true;
  streams: Array<{ opts: SttStreamOptions; ended: boolean }> = [];
  audioFrames: Int16Array[] = [];

  async openStream(opts: SttStreamOptions): Promise<SttStream> {
    const entry = { opts, ended: false };
    this.streams.push(entry);
    return {
      pushAudio: (pcm: Int16Array) => {
        this.audioFrames.push(pcm);
      },
      end: async () => {
        entry.ended = true;
      },
    };
  }

  emit(text: string, language?: string): void {
    const latest = this.streams[this.streams.length - 1]!;
    latest.opts.onFinal(language ? { text, language } : { text });
  }
}

class FakeMt implements TranslatorProvider {
  readonly name = 'fake-mt';
  calls: TranslateInput[] = [];

  constructor(private readonly handler: (input: TranslateInput) => Promise<string> = async (i) => `ع:${i.text}`) {}

  async translate(input: TranslateInput): Promise<{ text: string }> {
    this.calls.push(input);
    return { text: await this.handler(input) };
  }
}

class FakeTts implements TtsProvider {
  readonly name = 'fake-tts';
  readonly sampleRate = 24000;
  calls: TtsInput[] = [];

  constructor(private readonly failOn?: string) {}

  async synthesize(input: TtsInput): Promise<{ pcm: Int16Array; sampleRate: number }> {
    this.calls.push(input);
    if (this.failOn && input.text.includes(this.failOn)) throw new Error('tts exploded');
    return { pcm: Int16Array.from([1, 2, 3, 4]), sampleRate: this.sampleRate };
  }
}

interface Harness {
  pipeline: TranslationPipeline;
  stt: FakeStt;
  mt: FakeMt;
  tts: FakeTts;
  captions: CaptionEvent[];
  audio: Array<{ pcm: Int16Array; sampleRate: number }>;
  errors: Array<{ stage: string; message: string }>;
  dropped: string[];
}

async function setup(options: {
  settings?: SessionSettings;
  maxBacklog?: number;
  mtHandler?: (input: TranslateInput) => Promise<string>;
  ttsFailOn?: string;
  listenerPrefs?: () => ReadonlyArray<{ lang: TargetLang; dialect: TargetDialect }>;
} = {}): Promise<Harness> {
  const stt = new FakeStt();
  const mt = new FakeMt(options.mtHandler);
  const tts = new FakeTts(options.ttsFailOn);
  const captions: CaptionEvent[] = [];
  const audio: Array<{ pcm: Int16Array; sampleRate: number }> = [];
  const errors: Array<{ stage: string; message: string }> = [];
  const dropped: string[] = [];
  const pipeline = new TranslationPipeline({
    providers: { stt, mt, tts },
    settings: options.settings ?? { sourceLang: 'en', dialect: 'msa' },
    maxBacklog: options.maxBacklog ?? 3,
    now: () => 1_700_000_000_000,
    ...(options.listenerPrefs ? { listenerPrefs: options.listenerPrefs } : {}),
    callbacks: {
      onCaption: (c) => captions.push(c),
      onAudio: (pcm, sampleRate) => audio.push({ pcm, sampleRate }),
      onError: (err, stage) => errors.push({ stage, message: err.message }),
      onDropped: (_reason, text) => dropped.push(text),
    },
  });
  await pipeline.start();
  return { pipeline, stt, mt, tts, captions, audio, errors, dropped };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('TranslationPipeline', () => {
  it('translates segments in order, emits captions then audio, and passes context', async () => {
    const h = await setup();
    h.stt.emit('First sentence.');
    h.stt.emit('Second sentence.');
    await flush();
    await flush();

    expect(h.captions.map((c) => c.source)).toEqual(['First sentence.', 'Second sentence.']);
    expect(h.captions.map((c) => c.id)).toEqual([1, 2]);
    expect(h.captions.every((c) => c.audio)).toBe(true);
    expect(h.audio.map((a) => a.sampleRate)).toEqual([24000, 24000]);
    expect(h.tts.calls.map((c) => c.text)).toEqual(['ع:First sentence.', 'ع:Second sentence.']);

    // Second translation sees the first pair as context; language comes from settings.
    expect(h.mt.calls[0]?.language).toBe('en');
    expect(h.mt.calls[0]?.targetLang).toBe('ar');
    expect(h.mt.calls[1]?.context).toEqual([
      { source: 'First sentence.', translation: 'ع:First sentence.' },
    ]);
    expect(h.pipeline.getStats()).toMatchObject({ segmentsIn: 2, captionsOut: 2, audioOut: 2, errors: 0 });
  });

  it('produces listener-selected target languages and echoes when source equals target', async () => {
    let langs: TargetLang[] = ['en'];
    const h = await setup({
      settings: { sourceLang: 'ar', dialect: 'msa' },
      listenerPrefs: () => langs.map((lang) => ({ lang, dialect: 'msa' as TargetDialect })),
      mtHandler: async (input) => `[${input.targetLang}] ${input.text}`,
    });

    h.stt.emit('مساء الخير', 'ar');
    await flush();
    await flush();
    // Arabic speech echoed for the Arabic target; only English needed an MT call.
    expect(h.captions[0]?.translations).toEqual({ ar: 'مساء الخير', en: '[en] مساء الخير' });
    expect(h.captions[0]?.arabic).toBe('مساء الخير');
    expect(h.mt.calls.map((c) => c.targetLang)).toEqual(['en']);

    // A second listener needs German; the next caption includes ar/en/de.
    langs = ['en', 'de'];
    h.stt.emit('الرب راعي', 'ar');
    await flush();
    await flush();
    expect(h.captions[1]?.translations).toEqual({
      ar: 'الرب راعي',
      en: '[en] الرب راعي',
      de: '[de] الرب راعي',
    });
    expect(h.mt.calls.map((c) => c.targetLang)).toEqual(['en', 'en', 'de']);
    // Per-target context is kept for each language.
    expect(h.mt.calls[1]?.context).toEqual([{ source: 'مساء الخير', translation: '[en] مساء الخير' }]);
  });

  it('adds Arabic dialect variants only for listeners who asked for them', async () => {
    const prefs: Array<{ lang: TargetLang; dialect: TargetDialect }> = [
      { lang: 'ar', dialect: 'msa' },
      { lang: 'ar', dialect: 'egyptian' },
      { lang: 'en', dialect: 'gulf' },
    ];
    const h = await setup({
      settings: { sourceLang: 'en', dialect: 'msa' },
      listenerPrefs: () => prefs,
      mtHandler: async (input) => `[${input.targetLang}:${input.dialect}] ${input.text}`,
    });
    h.stt.emit('hello', 'en');
    await flush();
    await flush();
    expect(h.captions[0]?.translations).toEqual({ ar: '[ar:msa] hello', en: 'hello' });
    expect(h.captions[0]?.arabicVariants).toEqual({ egyptian: '[ar:egyptian] hello' });
    expect(h.captions[0]?.arabic).toBe('[ar:msa] hello');
    // English target equals the known source language, so it is echoed without an MT call.
    expect(h.mt.calls.map((c) => `${c.targetLang}:${c.dialect}`)).toEqual([
      'ar:msa',
      'ar:egyptian',
    ]);

    // Context buckets stay separate per language/dialect.
    h.stt.emit('again', 'en');
    await flush();
    await flush();
    const egyptianCall = h.mt.calls.filter((c) => c.targetLang === 'ar' && c.dialect === 'egyptian')[1];
    expect(egyptianCall?.context).toEqual([{ source: 'hello', translation: '[ar:egyptian] hello' }]);
    expect(h.captions[1]?.arabicVariants).toEqual({ egyptian: '[ar:egyptian] again' });
  });

  it('restyles dialectal Arabic speech per listener dialect and echoes matching dialects', async () => {
    // Speaker talks Egyptian Arabic. An MSA listener needs restyling; an Egyptian
    // listener can take the transcript as-is (echo); English needs translation.
    const h = await setup({
      settings: { sourceLang: 'ar', dialect: 'msa', speakerDialect: 'egyptian' },
      listenerPrefs: () => [
        { lang: 'ar', dialect: 'msa' },
        { lang: 'ar', dialect: 'egyptian' },
        { lang: 'en', dialect: 'msa' },
      ],
      mtHandler: async (input) => `[${input.targetLang}:${input.dialect}] ${input.text}`,
    });
    h.stt.emit('ازيك يا جماعة', 'ar');
    await flush();
    await flush();
    expect(h.captions[0]?.translations).toEqual({
      ar: '[ar:msa] ازيك يا جماعة',
      en: '[en:msa] ازيك يا جماعة',
    });
    expect(h.captions[0]?.arabicVariants).toEqual({ egyptian: 'ازيك يا جماعة' });
    expect(h.captions[0]?.arabic).toBe('[ar:msa] ازيك يا جماعة');
    expect(h.mt.calls.map((c) => `${c.targetLang}:${c.dialect}`)).toEqual([
      'ar:msa',
      'en:msa',
    ]);

    // Speaker on MSA: the MSA listener gets the echo, the Egyptian listener gets
    // an Egyptian rendering from MT.
    let prefs: Array<{ lang: TargetLang; dialect: TargetDialect }> = [
      { lang: 'ar', dialect: 'msa' },
      { lang: 'ar', dialect: 'egyptian' },
    ];
    const h2 = await setup({
      settings: { sourceLang: 'ar', dialect: 'msa', speakerDialect: 'msa' },
      listenerPrefs: () => prefs,
      mtHandler: async (input) => `[${input.targetLang}:${input.dialect}] ${input.text}`,
    });
    h2.stt.emit('السلام عليكم', 'ar');
    await flush();
    await flush();
    expect(h2.captions[0]?.translations).toEqual({ ar: 'السلام عليكم' });
    expect(h2.captions[0]?.arabicVariants).toEqual({ egyptian: '[ar:egyptian] السلام عليكم' });
    expect(h2.mt.calls.map((c) => `${c.targetLang}:${c.dialect}`)).toEqual(['ar:egyptian']);
    // Context for the Egyptian variant is kept separately from the MSA echo.
    prefs = [{ lang: 'ar', dialect: 'egyptian' }];
    h2.stt.emit('مرحبا', 'ar');
    await flush();
    await flush();
    const egyptianCall = h2.mt.calls.filter((c) => c.dialect === 'egyptian')[1];
    expect(egyptianCall?.context).toEqual([
      { source: 'السلام عليكم', translation: '[ar:egyptian] السلام عليكم' },
    ]);
  });

  it('keeps captions when one target language fails and reports the error', async () => {
    const h = await setup({
      listenerPrefs: () => [{ lang: 'de', dialect: 'msa' }],
      mtHandler: async (input) => {
        if (input.targetLang === 'de') throw new Error('german failed');
        return `ع:${input.text}`;
      },
    });
    h.stt.emit('first');
    h.stt.emit('second');
    for (let i = 0; i < 4; i++) await flush();

    expect(h.captions.map((c) => c.source)).toEqual(['first', 'second']);
    expect(h.captions[0]?.arabic).toBe('ع:first');
    expect(h.captions[0]?.translations).toEqual({ ar: 'ع:first' });
    expect(h.errors).toEqual([
      { stage: 'mt', message: 'german failed' },
      { stage: 'mt', message: 'german failed' },
    ]);
  });

  it('skips TTS for older segments when the backlog exceeds maxBacklog (latency guard)', async () => {
    const h = await setup({ maxBacklog: 1 });
    // Enqueue four segments before the first translation resolves.
    h.stt.emit('one');
    h.stt.emit('two');
    h.stt.emit('three');
    h.stt.emit('four');
    await flush();
    await flush();
    await flush();

    expect(h.captions.map((c) => c.source)).toEqual(['one', 'two', 'three', 'four']);
    expect(h.captions.map((c) => c.audio)).toEqual([false, false, true, true]);
    expect(h.tts.calls.map((c) => c.text)).toEqual(['ع:three', 'ع:four']);
    expect(h.audio).toHaveLength(2);
    expect(h.dropped).toEqual(['one', 'two']);
    expect(h.pipeline.getStats()).toMatchObject({ audioSkipped: 2, captionsOut: 4, audioOut: 2 });
  });

  it('continues after MT and TTS failures and reports the failing stage', async () => {
    const h = await setup({
      mtHandler: async (input) => {
        if (input.text === 'bad') throw new Error('mt exploded');
        return `ع:${input.text}`;
      },
      ttsFailOn: 'silent',
    });
    h.stt.emit('bad');
    h.stt.emit('good');
    h.stt.emit('silent');
    h.stt.emit('last');
    for (let i = 0; i < 6; i++) await flush();

    expect(h.captions.map((c) => c.source)).toEqual(['good', 'silent', 'last']);
    // 'silent' keeps its caption but produces no audio; 'last' still gets audio.
    expect(h.tts.calls.map((c) => c.text)).toEqual(['ع:good', 'ع:silent', 'ع:last']);
    expect(h.audio.map((a) => a.pcm.length)).toEqual([4, 4]);
    expect(h.errors).toEqual([
      { stage: 'mt', message: 'mt exploded' },
      { stage: 'tts', message: 'tts exploded' },
    ]);
  });

  it('applies dialect changes immediately and reopens the STT stream on language change', async () => {
    const h = await setup();
    expect(h.stt.streams).toHaveLength(1);

    await h.pipeline.setSettings({ sourceLang: 'en', dialect: 'gulf' });
    expect(h.stt.streams).toHaveLength(1);

    await h.pipeline.setSettings({ sourceLang: 'de', dialect: 'gulf' });
    expect(h.stt.streams).toHaveLength(2);
    expect(h.stt.streams[0]?.ended).toBe(true);
    expect(h.stt.streams[1]?.opts.language).toBe('de');
    expect(h.stt.streams[1]?.opts.sampleRate).toBe(16000);

    h.stt.emit('Gott ist die Liebe.', 'de');
    await flush();
    await flush();
    expect(h.mt.calls[0]?.dialect).toBe('gulf');
    expect(h.mt.calls[0]?.language).toBe('de');
    expect(h.captions[0]?.dialect).toBe('gulf');
  });

  it('forwards microphone audio and ignores everything after stop()', async () => {
    const h = await setup();
    const pcm = Int16Array.from([10, 20, 30]);
    h.pipeline.pushAudio(pcm);
    expect(h.stt.audioFrames).toEqual([pcm]);

    await h.pipeline.stop();
    expect(h.stt.streams[0]?.ended).toBe(true);
    h.pipeline.pushAudio(pcm);
    h.stt.emit('late segment');
    await flush();
    expect(h.stt.audioFrames).toHaveLength(1);
    expect(h.captions).toHaveLength(0);
  });

  it('ignores empty transcripts and includes detected language on captions', async () => {
    const h = await setup({ settings: { sourceLang: 'auto', dialect: 'msa' } });
    h.stt.emit('   ');
    h.stt.emit('Denn also hat Gott die Welt geliebt.', 'de');
    await flush();
    await flush();
    expect(h.captions).toHaveLength(1);
    expect(h.captions[0]).toMatchObject({ sourceLang: 'de', dialect: 'msa' });
    expect(h.mt.calls[0]?.language).toBe('de');
  });
});
