import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BrowserStt,
  languageCodeForRecognition,
  pickArabicVoice,
  pickVoiceForLang,
  recognitionLangForSource,
  shouldUseServerSttFirst,
  ttsLangForDialect,
  ttsLangForTarget,
} from '../src/lib/speech';

class FakeRecognition {
  static instances: FakeRecognition[] = [];
  static startError: unknown = null;
  lang = '';
  continuous = false;
  interimResults = false;
  maxAlternatives = 1;
  onstart: (() => void) | null = null;
  onaudiostart: (() => void) | null = null;
  onaudioend: (() => void) | null = null;
  onsoundstart: (() => void) | null = null;
  onsoundend: (() => void) | null = null;
  onspeechstart: (() => void) | null = null;
  onspeechend: (() => void) | null = null;
  onnomatch: (() => void) | null = null;
  onresult: ((event: unknown) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  started = false;
  aborted = false;

  constructor() {
    FakeRecognition.instances.push(this);
  }

  start(): void {
    if (FakeRecognition.startError) throw FakeRecognition.startError;
    this.started = true;
    this.onstart?.();
  }

  stop(): void {
    this.started = false;
  }

  abort(): void {
    this.aborted = true;
    this.started = false;
  }
}

describe('speech language helpers', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('maps source languages to BCP-47 recognition languages', () => {
    expect(recognitionLangForSource('en')).toBe('en-US');
    expect(recognitionLangForSource('de')).toBe('de-DE');
    expect(recognitionLangForSource('he')).toBe('he-IL');
    expect(recognitionLangForSource('fr')).toBe('fr-FR');
    expect(recognitionLangForSource('auto')).toMatch(/^[a-z]{2}-[A-Z]{2}$/);
  });

  it('auto mode always yields a region-qualified recognition tag', () => {
    vi.stubGlobal('navigator', { language: 'he' });
    expect(recognitionLangForSource('auto')).toBe('he-IL');
    vi.stubGlobal('navigator', { language: 'en' });
    expect(recognitionLangForSource('auto')).toBe('en-US');
    vi.stubGlobal('navigator', { language: 'fr' });
    expect(recognitionLangForSource('auto')).toBe('fr-FR');
    vi.stubGlobal('navigator', { language: 'de' });
    expect(recognitionLangForSource('auto')).toBe('de-DE');
    vi.stubGlobal('navigator', { language: 'en-GB' });
    expect(recognitionLangForSource('auto')).toBe('en-GB');
    vi.stubGlobal('navigator', { language: 'en_us' });
    expect(recognitionLangForSource('auto')).toBe('en-us');
    vi.stubGlobal('navigator', { language: 'es-ES' });
    expect(recognitionLangForSource('auto')).toBe('en-US');
    vi.stubGlobal('navigator', { language: '' });
    expect(recognitionLangForSource('auto')).toBe('en-US');
  });

  it('maps Arabic recognition locales from the dialect picker', () => {
    expect(recognitionLangForSource('ar', 'msa')).toBe('ar-SA');
    expect(recognitionLangForSource('ar', 'gulf')).toBe('ar-SA');
    expect(recognitionLangForSource('ar', 'egyptian')).toBe('ar-EG');
    expect(recognitionLangForSource('ar', 'levantine')).toBe('ar-LB');
    expect(recognitionLangForSource('ar', 'maghrebi')).toBe('ar-MA');
    expect(languageCodeForRecognition('ar-EG')).toBe('ar');
    expect(languageCodeForRecognition('he-IL')).toBe('he');
  });

  it('maps target languages to speech-synthesis tags and voices', () => {
    const voice = (lang: string, name: string) => ({ lang, name }) as SpeechSynthesisVoice;
    expect(ttsLangForTarget('ar', 'egyptian')).toBe('ar-EG');
    expect(ttsLangForTarget('ar', 'msa')).toBe('ar-SA');
    expect(ttsLangForTarget('en', 'msa')).toBe('en-US');
    expect(ttsLangForTarget('de', 'msa')).toBe('de-DE');
    expect(ttsLangForTarget('he', 'msa')).toBe('he-IL');
    const voices = [voice('en-US', 'English'), voice('de-DE', 'Deutsch'), voice('he-IL', 'Ivrit')];
    expect(pickVoiceForLang(voices, 'de-DE')?.name).toBe('Deutsch');
    expect(pickVoiceForLang(voices, 'he-IL')?.name).toBe('Ivrit');
    expect(pickVoiceForLang(voices, 'en-GB')?.name).toBe('English');
    expect(pickVoiceForLang(voices, 'fr-FR')).toBeNull();
  });

  it('maps BCP-47 recognition codes back to source language codes', () => {
    expect(languageCodeForRecognition('en-US')).toBe('en');
    expect(languageCodeForRecognition('he-IL')).toBe('he');
    expect(languageCodeForRecognition('es-ES')).toBeUndefined();
  });

  it('maps dialects to Arabic synthesis languages', () => {
    expect(ttsLangForDialect('msa')).toBe('ar-SA');
    expect(ttsLangForDialect('egyptian')).toBe('ar-EG');
    expect(ttsLangForDialect('levantine')).toBe('ar-LB');
    expect(ttsLangForDialect('maghrebi')).toBe('ar-MA');
  });

  it('prefers an exact-dialect voice, then falls back to another Arabic voice', () => {
    const voice = (lang: string, name: string) => ({ lang, name }) as SpeechSynthesisVoice;
    const voices = [voice('en-US', 'English'), voice('ar-SA', 'Saudi'), voice('ar-EG', 'Egyptian')];
    expect(pickArabicVoice(voices, 'egyptian')?.name).toBe('Egyptian');
    expect(pickArabicVoice(voices, 'gulf')?.name).toBe('Saudi');
    expect(pickArabicVoice(voices, 'maghrebi')?.name).toBe('Saudi');
    expect(pickArabicVoice([voice('en-US', 'English')], 'msa')).toBeNull();
  });
});

describe('BrowserStt mobile failure handling', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    FakeRecognition.instances = [];
    FakeRecognition.startError = null;
  });

  function setup() {
    vi.stubGlobal('window', { webkitSpeechRecognition: FakeRecognition });
    const onFinal = vi.fn();
    const onInterim = vi.fn();
    const onActivity = vi.fn();
    const onError = vi.fn();
    const stt = new BrowserStt('ar-EG', { onFinal, onInterim, onActivity, onError });
    return { stt, onFinal, onInterim, onActivity, onError };
  }

  it('stops retrying and reports a fatal recognition error', () => {
    vi.useFakeTimers();
    const { stt, onError } = setup();
    stt.start();
    const rec = FakeRecognition.instances[0]!;
    expect(rec.lang).toBe('ar-EG');
    expect(stt.active).toBe(true);

    rec.onerror?.({ error: 'audio-capture' });
    expect(stt.active).toBe(false);
    expect(onError).toHaveBeenCalledWith(expect.any(String), 'audio-capture');

    rec.onend?.();
    vi.advanceTimersByTime(2000);
    expect(FakeRecognition.instances).toHaveLength(1);
  });

  it('does not silently restart forever when start() throws a permission error', () => {
    vi.useFakeTimers();
    const denied = new Error('denied');
    denied.name = 'NotAllowedError';
    FakeRecognition.startError = denied;
    const { stt, onError } = setup();
    stt.start();
    expect(stt.active).toBe(false);
    expect(onError).toHaveBeenCalledWith(expect.any(String), 'not-allowed');
    vi.advanceTimersByTime(2000);
    expect(FakeRecognition.instances).toHaveLength(1);
  });

  it('reports start-failed after repeated unexpected start() exceptions', () => {
    vi.useFakeTimers();
    FakeRecognition.startError = new Error('boom');
    const { stt, onError } = setup();
    stt.start();
    vi.advanceTimersByTime(5000);
    expect(stt.active).toBe(false);
    expect(FakeRecognition.instances.length).toBe(4);
    expect(onError).toHaveBeenLastCalledWith(expect.any(String), 'start-failed');
  });

  it('restarts after a normal end (continuous listening)', () => {
    vi.useFakeTimers();
    const { stt } = setup();
    stt.start();
    const first = FakeRecognition.instances[0]!;
    first.onend?.();
    vi.advanceTimersByTime(350);
    expect(FakeRecognition.instances).toHaveLength(2);
    expect(FakeRecognition.instances[1]!.started).toBe(true);
    stt.stop();
  });

  it('delivers final transcripts', () => {
    const { stt, onFinal, onActivity } = setup();
    stt.start();
    const rec = FakeRecognition.instances[0]!;
    rec.onresult?.({
      resultIndex: 0,
      results: { length: 1, 0: { isFinal: true, length: 1, 0: { transcript: ' مرحبا ' } } },
    });
    expect(onFinal).toHaveBeenCalledWith('مرحبا');
    expect(onActivity).not.toHaveBeenCalled();
    stt.stop();
  });

  it('prefers server STT directly on mobile user agents', () => {
    expect(
      shouldUseServerSttFirst(
        'Mozilla/5.0 (Linux; Android 15; SM-S938B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36',
      ),
    ).toBe(true);
    expect(
      shouldUseServerSttFirst(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
      ),
    ).toBe(true);
    expect(
      shouldUseServerSttFirst(
        'Mozilla/5.0 (iPad; CPU OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
      ),
    ).toBe(true);
    expect(
      shouldUseServerSttFirst(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0',
      ),
    ).toBe(false);
  });

  it('emits state transitions and exact error codes without transcript text', () => {
    vi.stubGlobal('window', { webkitSpeechRecognition: FakeRecognition });
    const onDiagnostic = vi.fn();
    const stt = new BrowserStt('ar-SA', { onFinal: vi.fn(), onDiagnostic });
    stt.start();
    const rec = FakeRecognition.instances[0]!;
    rec.onaudiostart?.();
    rec.onsoundstart?.();
    rec.onspeechstart?.();
    rec.onnomatch?.();
    rec.onerror?.({ error: 'network' });
    rec.onresult?.({
      resultIndex: 0,
      results: { length: 1, 0: { isFinal: false, length: 1, 0: { transcript: 'سر' } } },
    });
    const events = onDiagnostic.mock.calls.map(([event]) => event);
    expect(events.map((event) => event.type)).toEqual([
      'spawn',
      'start',
      'audiostart',
      'soundstart',
      'speechstart',
      'nomatch',
      'error',
      'result',
    ]);
    expect(events).toContainEqual({ type: 'error', code: 'network' });
    expect(events[7]).toEqual({ type: 'result', detail: 'interim' });
    expect(JSON.stringify(events)).not.toContain('سر');
    stt.stop();
    expect(onDiagnostic.mock.calls.map(([event]) => event.type)).toContain('stop');
  });

  it('emits interim preview text and suppresses immediate duplicate finals', () => {
    const { stt, onFinal, onInterim } = setup();
    stt.start();
    const rec = FakeRecognition.instances[0]!;
    rec.onresult?.({
      resultIndex: 0,
      results: { length: 1, 0: { isFinal: false, length: 1, 0: { transcript: ' Hel' } } },
    });
    expect(onInterim).toHaveBeenCalledWith('Hel');
    expect(onFinal).not.toHaveBeenCalled();

    rec.onresult?.({
      resultIndex: 0,
      results: { length: 1, 0: { isFinal: true, length: 1, 0: { transcript: 'Hello world' } } },
    });
    expect(onFinal).toHaveBeenCalledTimes(1);
    // Re-emitted identical final result from an automatic restart is ignored.
    rec.onresult?.({
      resultIndex: 0,
      results: { length: 1, 0: { isFinal: true, length: 1, 0: { transcript: 'Hello world.' } } },
    });
    expect(onFinal).toHaveBeenCalledTimes(1);
    // A different final is still delivered, even if short.
    rec.onresult?.({
      resultIndex: 0,
      results: { length: 1, 0: { isFinal: true, length: 1, 0: { transcript: 'Amen' } } },
    });
    expect(onFinal).toHaveBeenLastCalledWith('Amen');
    stt.stop();
  });

  it('signals activity for interim results without emitting a final', () => {
    const { stt, onFinal, onActivity } = setup();
    stt.start();
    const rec = FakeRecognition.instances[0]!;
    rec.onresult?.({
      resultIndex: 0,
      results: { length: 1, 0: { isFinal: false, length: 1, 0: { transcript: ' مرح' } } },
    });
    expect(onActivity).toHaveBeenCalledTimes(1);
    expect(onFinal).not.toHaveBeenCalled();
    stt.stop();
  });
});
