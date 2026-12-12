function waveFile(samples, sampleRate) {
    const buffer = new ArrayBuffer(44 + samples.length * 2);
    const header = new DataView(buffer);
    const writeTag = (offset, tag) => {
        for (let index = 0; index < tag.length; index++) header.setUint8(offset + index, tag.charCodeAt(index));
    };
    writeTag(0, 'RIFF');
    header.setUint32(4, buffer.byteLength - 8, true);
    writeTag(8, 'WAVE');
    writeTag(12, 'fmt ');
    header.setUint32(16, 16, true);
    header.setUint16(20, 1, true);
    header.setUint16(22, 1, true);
    header.setUint32(24, sampleRate, true);
    header.setUint32(28, sampleRate * 2, true);
    header.setUint16(32, 2, true);
    header.setUint16(34, 16, true);
    writeTag(36, 'data');
    header.setUint32(40, samples.length * 2, true);
    samples.forEach((sample, index) => {
        header.setInt16(44 + index * 2, Math.max(-1, Math.min(1, sample)) * 32767, true);
    });
    return new Blob([buffer], { type: 'audio/wav' });
}

export function startVoicePreview(onText) {
    if (!navigator.onLine || !window.isAPIKeyConfigured() || !window.AudioContext || !window.AudioWorkletNode) return;
    let audio;
    try {
        audio = new AudioContext();
    } catch {
        return;
    }
    const abort = new AbortController();
    const queued = [];
    const passages = [];
    let transcribing = false;
    const stop = () => {
        if (abort.signal.aborted) return;
        abort.abort();
        queued.length = 0;
        void audio.close().catch(() => {});
    };
    void audio.resume().catch(stop);
    async function transcribe() {
        if (transcribing) return;
        transcribing = true;
        try {
            while (queued.length && !abort.signal.aborted) {
                if (!navigator.onLine || !window.isAPIKeyConfigured()) break;
                const form = new FormData();
                form.set('file', waveFile(queued.shift(), audio.sampleRate), 'live-voice.wav');
                form.set('model', 'gpt-4o-mini-transcribe');
                const response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
                    method: 'POST', body: form,
                    headers: { Authorization: 'Bearer ' + window.getAPIKey() },
                    signal: AbortSignal.any([abort.signal, AbortSignal.timeout(8000)])
                });
                if (!response.ok) {
                    if ([401, 403, 429].includes(response.status)) stop();
                    continue;
                }
                const { text } = await response.json();
                if (!abort.signal.aborted && typeof text === 'string' && text.trim()) {
                    passages.push(text.trim());
                    onText(passages.join(' '));
                }
            }
        } catch {
            // The full recording still goes through the saved-audio transcription queue.
        } finally {
            transcribing = false;
        }
    }
    return {
        async attach(microphone) {
            if (abort.signal.aborted) return;
            try {
                await audio.audioWorklet.addModule(new URL('./inspection-voice-processor.js', import.meta.url));
                if (abort.signal.aborted) return;
                const processor = new AudioWorkletNode(audio, 'apex-voice-preview');
                processor.port.onmessage = event => {
                    if (abort.signal.aborted) return;
                    if (queued.length === 2) queued.shift();
                    queued.push(event.data);
                    void transcribe();
                };
                const mute = audio.createGain();
                mute.gain.value = 0;
                audio.createMediaStreamSource(microphone).connect(processor);
                processor.connect(mute).connect(audio.destination);
            } catch {
                stop();
            }
        },
        stop
    };
}
