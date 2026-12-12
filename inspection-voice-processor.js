class ApexVoicePreview extends AudioWorkletProcessor {
    constructor() {
        super();
        this.samples = new Float32Array(sampleRate * 3);
        this.length = 0;
        this.energy = 0;
        this.port.onmessage = event => {
            if (event.data === 'flush') this.send(true);
        };
    }

    send(final) {
        const samples = final ? this.samples.slice(0, this.length) : this.samples;
        const audible = this.length > 0 && Math.sqrt(this.energy / this.length) >= 0.006;
        this.port.postMessage({ samples, audible, final }, [samples.buffer]);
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
            if (this.length === this.samples.length) this.send(false);
        }
        return true;
    }
}

registerProcessor('apex-voice-preview', ApexVoicePreview);
