const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
    const browser = await chromium.launch({
        ...(process.env.APEX_CHROMIUM ? { executablePath: process.env.APEX_CHROMIUM } : { channel: 'chrome' }),
        args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
    });
    try {
        const page = await browser.newPage({
            viewport: { width: 390, height: 740 }, isMobile: true, hasTouch: true,
            userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1'
        });
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.addInitScript(() => {
            localStorage.setItem('chatgpt_api_key', 'sk-test');
            Object.defineProperty(navigator, 'vendor', { value: 'Apple Computer, Inc.' });
            window.speechStarts = 0;
            window.SpeechRecognition = window.webkitSpeechRecognition = class {
                start() { window.speechStarts++; }
            };
            window.microphones = [];
            window.MediaRecorder = class extends MediaRecorder {
                get state() { return this.running ? 'recording' : 'inactive'; }
                start() {
                    this.running = true;
                    this.take = window.microphones.push(this.stream.getAudioTracks()[0]);
                }
                stop() {
                    this.running = false;
                    // An interrupted recorder can deliver its only bytes after the error event.
                    if (this.take === 1) this.dispatchEvent(new Event('error'));
                    setTimeout(() => {
                        const data = new Blob(this.take === 3 ? [] : ['take-' + this.take], { type: 'audio/mp4' });
                        this.dispatchEvent(new BlobEvent('dataavailable', { data }));
                        setTimeout(() => this.dispatchEvent(new Event('stop')), 0);
                    }, 0);
                }
            };
        });
        const notes = ['Here is the sink.', 'The supply line is dry.'];
        const shortNote = 'I checked the trim.';
        await page.route('https://api.openai.com/v1/responses', route => route.fulfill({ status: 503 }));
        await page.route('https://api.openai.com/v1/audio/transcriptions', route => {
            const data = route.request().postDataBuffer();
            if (data.includes('field-note.wav') && data.includes('RIFF')) {
                return route.fulfill({ json: { text: shortNote } });
            }
            const text = data.includes('take-1') ? notes[0] : data.includes('take-2') ? notes[1] : '';
            return route.fulfill({ json: { text } });
        });
        await page.goto((process.env.APEX_TEST_URL || 'http://127.0.0.1:8000') + '/inspection-capture.html');
        await page.locator('#typeOpeningNote').tap();
        await page.locator('#openingText').fill('Water loss in the hall bathroom.');
        await page.locator('#openingFallback button').tap();
        await page.locator('#openCamera').tap();
        const shutter = page.locator('#shutter');
        const start = page.getByRole('button', { name: 'Start voice note', exact: true });
        for (const count of [1, 2]) {
            if (count === 2) await start.tap();
            await page.waitForFunction(n => window.speechStarts || window.microphones[n - 1]?.readyState === 'live', count);
            assert.equal(await page.evaluate(() => window.speechStarts), 0, 'Do not compete with native speech for the microphone');
            await shutter.tap();
            await page.locator('#progressText').getByText(count === 1 ? '1 photo captured' : '2 photos captured').waitFor();
            await page.getByRole('button', { name: 'Stop voice note', exact: true }).tap();
            await start.waitFor();
            assert.ok(await shutter.isEnabled());
            await page.waitForFunction(text => Object.values(InspectionStore.get().observations)
                .some(note => note.details === text), notes[count - 1]);
            assert.equal(await page.locator('#voiceText').inputValue(), notes.slice(0, count).join('\n'));
        }
        const saved = await page.evaluate(() => {
            const record = InspectionStore.get();
            return Promise.all(Object.values(record.photos).map(async photo => {
                const note = record.observations[photo.fieldCaptureNoteId];
                const audio = await InspectionStore.readStoredAsset(note.audioKey);
                return [photo.fieldCaptureShot, note.fieldCaptureShot, note.details, await audio.text()];
            }));
        });
        assert.deepEqual(saved, notes.map((text, i) => ['water-hall-bathroom', 'water-hall-bathroom', text, 'take-' + (i + 1)]));

        // Supply an audible test signal for less than one preview interval.
        // MediaRecorder returns zero bytes. The worklet still has real samples.
        await page.evaluate(() => {
            const request = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
            navigator.mediaDevices.getUserMedia = async () => {
                navigator.mediaDevices.getUserMedia = request;
                const audio = window.testAudio = new AudioContext();
                const oscillator = audio.createOscillator();
                const destination = audio.createMediaStreamDestination();
                oscillator.connect(destination);
                oscillator.start();
                return destination.stream;
            };
        });
        await start.tap();
        await page.waitForFunction(() => window.testAudio?.currentTime > 0.65);
        await page.locator('#voice').tap();
        await start.waitFor();
        await page.evaluate(() => window.testAudio.close());
        await page.waitForFunction(text => document.getElementById('voiceText').value.endsWith(text), shortNote, { timeout: 6000 });
        assert.ok(await page.evaluate(async () => {
            const note = Object.values(InspectionStore.get().observations).at(-1);
            const audio = await InspectionStore.readStoredAsset(note.audioKey);
            return audio.type === 'audio/wav' && audio.size > 44 && window.microphones.every(track => track.readyState === 'ended');
        }));

        // A denied microphone must not cost the inspector a photo.
        await page.locator('#closeCamera').tap();
        await page.evaluate(() => {
            const request = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
            navigator.mediaDevices.getUserMedia = async constraints => {
                if (!constraints.audio) return request(constraints);
                window.micDenied = true;
                throw new DOMException('Microphone access denied', 'NotAllowedError');
            };
        });
        await page.locator('#openCamera').tap();
        await page.waitForFunction(() => window.micDenied);
        await page.locator('#voiceStatus').getByText(/Microphone blocked/).waitFor();
        await shutter.tap();
        await page.locator('#progressText').getByText('3 photos captured').waitFor();
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
