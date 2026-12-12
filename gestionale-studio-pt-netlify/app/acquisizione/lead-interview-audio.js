class VisitAudioProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.part = new Int16Array(16000 * 32);
    this.length = 0;
    this.sum = 0;
    this.weight = 0;
    this.stopped = false;
    this.port.onmessage = event => {
      if (event.data !== 'stop' || this.stopped) return;
      this.stopped = true;
      if (this.weight) this.sample(this.sum / this.weight);
      this.flush();
      this.port.postMessage({ type: 'stopped' });
    };
  }

  sample(value) {
    this.part[this.length++] = Math.round(Math.max(-1, Math.min(1, value)) * 32767);
    if (this.length === this.part.length) this.flush();
  }

  flush() {
    if (!this.length) return;
    const pcm = this.part.slice(0, this.length);
    this.port.postMessage({ type: 'part', pcm }, [pcm.buffer]);
    this.length = 0;
  }

  process(inputs) {
    if (this.stopped) return false;
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    const samplesPerOutput = sampleRate / 16000;
    for (const value of channel) {
      let remaining = 1;
      while (remaining > 1e-8) {
        const weight = Math.min(remaining, samplesPerOutput - this.weight);
        this.sum += value * weight;
        this.weight += weight;
        remaining -= weight;
        if (this.weight >= samplesPerOutput - 1e-8) {
          this.sample(this.sum / samplesPerOutput);
          this.sum = 0;
          this.weight = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('visit-audio', VisitAudioProcessor);
