/**
 * PCM capture AudioWorklet (classic script loaded via audioWorklet.addModule).
 *
 * Batches the microphone input into fixed-size mono Float32 frames (~40 ms at
 * the AudioContext sample rate) and posts them to the main thread, which
 * resamples to 16 kHz and encodes PCM16 for the relay.
 *
 * processorOptions.chunkSamples: frame size in samples (default: 40 ms).
 */
class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const processorOptions = (options && options.processorOptions) || {};
    const requested = Math.round(Number(processorOptions.chunkSamples) || sampleRate * 0.04);
    this._chunk = Math.max(128, Math.min(8192, requested));
    this._buffer = new Float32Array(this._chunk);
    this._offset = 0;
    this._active = true;
    this.port.onmessage = (event) => {
      const data = event.data;
      if (data && data.type === 'stop') {
        this._active = false;
      } else if (data && data.type === 'reset') {
        this._offset = 0;
      }
    };
  }

  process(inputs) {
    if (!this._active) return false;
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const channel = input[0];
    if (!channel || channel.length === 0) return true;

    let read = 0;
    while (read < channel.length) {
      const space = this._chunk - this._offset;
      const take = Math.min(space, channel.length - read);
      this._buffer.set(channel.subarray(read, read + take), this._offset);
      this._offset += take;
      read += take;
      if (this._offset === this._chunk) {
        const frame = this._buffer.slice();
        this.port.postMessage(frame, [frame.buffer]);
        this._offset = 0;
      }
    }
    return true;
  }
}

registerProcessor('pcm-capture', PcmCaptureProcessor);
