/* global AudioWorkletProcessor, registerProcessor, sampleRate */
class MicrophonePcm extends AudioWorkletProcessor {
  constructor() {
    super();
    this.sampleTotal = 0;
    this.sampleCount = 0;
    this.phase = 0;
    this.chunk = new Uint8Array(3200);
    this.offset = 0;
    this.flushed = false;
    this.port.onmessage = ({ data }) => {
      if (data !== 'flush' || this.flushed) return;
      this.flushed = true;
      if (this.offset) {
        const samples = this.chunk.slice(0, this.offset);
        this.port.postMessage(samples, [samples.buffer]);
      }
      this.port.postMessage('flushed');
    };
  }

  process(inputs) {
    const samples = inputs[0]?.[0];
    if (!samples || this.flushed) return true;
    let pcm = new DataView(this.chunk.buffer);
    for (const sample of samples) {
      this.sampleTotal += sample;
      this.sampleCount++;
      this.phase += 16000;
      if (this.phase < sampleRate) continue;
      this.phase -= sampleRate;
      const average = Math.max(-1, Math.min(1, this.sampleTotal / this.sampleCount));
      pcm.setInt16(this.offset, average < 0 ? average * 32768 : average * 32767, true);
      this.sampleTotal = 0;
      this.sampleCount = 0;
      this.offset += 2;
      if (this.offset === this.chunk.length) {
        this.port.postMessage(this.chunk, [this.chunk.buffer]);
        this.chunk = new Uint8Array(3200);
        pcm = new DataView(this.chunk.buffer);
        this.offset = 0;
      }
    }
    return true;
  }
}

registerProcessor('niusha-mic', MicrophonePcm);
