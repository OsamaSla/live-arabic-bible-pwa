import type { ListenerMode } from '@assembly/shared';

/** True when the mode includes streamed Arabic audio. */
export function modeHasAudio(mode: ListenerMode): boolean {
  return mode === 'audio_captions' || mode === 'audio_only';
}

/** True when the mode includes live captions. */
export function modeHasCaptions(mode: ListenerMode): boolean {
  return mode === 'audio_captions' || mode === 'captions_only';
}
