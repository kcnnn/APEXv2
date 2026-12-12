// Forward a tenth of a second of input per message. Output stays silent.
class ApexVoicePreview extends AudioWorkletProcessor {
    constructor() {
        super();
        this.samples = new Float32Array(Math.round(sampleRate / 10));
        this.length = 0;
        this.port.onmessage = event => {
            if (event.data === 'flush') this.send(true);
        };
    }

    send(final) {
        const samples = final ? this.samples.slice(0, this.length) : this.samples;
        this.port.postMessage({ samples, final }, [samples.buffer]);
        this.samples = new Float32Array(Math.round(sampleRate / 10));
        this.length = 0;
    }

    process(inputs) {
        const microphone = inputs[0]?.[0];
        if (!microphone?.length) return true;
        for (const sample of microphone) {
            this.samples[this.length++] = sample;
            if (this.length === this.samples.length) this.send(false);
        }
        return true;
    }
}

registerProcessor('apex-voice-preview', ApexVoicePreview);
