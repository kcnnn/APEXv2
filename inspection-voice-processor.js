class ApexVoicePreview extends AudioWorkletProcessor {
    constructor() {
        super();
        this.samples = new Float32Array(sampleRate * 3);
        this.length = 0;
        this.energy = 0;
    }

    process(inputs) {
        const microphone = inputs[0]?.[0];
        if (!microphone?.length) return true;
        for (const sample of microphone) {
            this.samples[this.length++] = sample;
            this.energy += sample * sample;
            if (this.length === this.samples.length) {
                if (Math.sqrt(this.energy / this.length) >= 0.006) {
                    this.port.postMessage(this.samples, [this.samples.buffer]);
                    this.samples = new Float32Array(sampleRate * 3);
                }
                this.length = 0;
                this.energy = 0;
            }
        }
        return true;
    }
}

registerProcessor('apex-voice-preview', ApexVoicePreview);
