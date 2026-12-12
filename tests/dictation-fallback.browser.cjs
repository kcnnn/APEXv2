const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
    const browser = await chromium.launch({
        ...(process.env.APEX_CHROMIUM ? { executablePath: process.env.APEX_CHROMIUM } : { channel: 'chrome' }),
        args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
    });
    try {
        const page = await browser.newPage({ viewport: { width: 390, height: 720 }, hasTouch: true });
        await page.addInitScript(() => {
            window.speechFailure = 'not-allowed';
            window.MediaRecorder = class extends window.MediaRecorder {
                start() {
                    super.start();
                    window.cameraAudioStarted = true;
                    window.microphoneTracks = this.stream.getAudioTracks();
                }
            };
            window.SpeechRecognition = class {
                start() {
                    if (window.speechFailure === 'empty-on-stop') {
                        window.endEmptySpeech = () => this.onend();
                        this.onstart();
                        return;
                    }
                    if (window.speechFailure === 'partial') {
                        const interim = Object.assign([{ transcript: 'Door has a dent.' }], { isFinal: false });
                        this.onresult({ resultIndex: 0, results: [interim] });
                    } else {
                        this.onerror({ error: window.speechFailure });
                    }
                    this.onend();
                }
                stop() { this.onend(); }
            };
        });
        const url = (process.env.APEX_TEST_URL || 'http://127.0.0.1:8000') + '/inspection-capture.html';
        await page.goto(url);
        await page.evaluate(() => {
            InspectionStore.note('fieldCapture', { loss: 'hail', locationWorkflow: 'automatic', active: 'front', taps: 0 });
        });
        await page.reload();
        const start = page.getByRole('button', { name: 'Start voice note', exact: true });
        await start.tap();
        await page.getByText(/browser blocked microphone or speech access/).waitFor();
        assert.equal(await page.getByLabel('Field note', { exact: true }).isVisible(), true);
        await page.evaluate(() => { window.speechFailure = 'network'; });
        await start.tap();
        await page.getByText(/speech service couldn’t connect/).waitFor();
        await page.getByRole('button', { name: 'Record voice note', exact: true }).tap();
        await page.getByText('Recording on this device…').waitFor();
        await page.getByRole('button', { name: 'Stop voice note', exact: true }).tap();
        await page.getByText('Voice recording saved. Set up OpenAI to transcribe it.').waitFor();
        const localAudio = await page.evaluate(async () => {
            const note = Object.values(InspectionStore.get().observations).find(note => note.audioPending);
            const audio = note && await InspectionStore.readStoredAsset(note.audioKey);
            return audio instanceof Blob && audio.size > 0 && note.location === 'Front elevation';
        });
        assert.equal(localAudio, true);
        await page.reload();
        await page.evaluate(() => { window.speechFailure = 'no-speech'; });
        await start.tap();
        await page.getByText(/browser returned no speech/).waitFor();
        await page.getByRole('button', { name: 'Record voice note', exact: true }).waitFor();
        await page.getByRole('link', { name: 'Set up OpenAI to transcribe' }).waitFor();
        await page.reload();
        await page.evaluate(() => { window.speechFailure = 'partial'; });
        await start.tap();
        await page.getByText('Review and save the draft transcript below.').waitFor();
        assert.equal(await page.getByLabel('Field note', { exact: true }).inputValue(), 'Door has a dent.');
        await page.getByRole('button', { name: 'Save note', exact: true }).tap();
        await page.locator('#savedFieldNotes').getByText('Door has a dent.', { exact: true }).waitFor();
        let transcriptions = 0;
        let previews = 0;
        await page.route('https://api.openai.com/v1/audio/transcriptions', route => {
            const audio = route.request().postDataBuffer();
            if (audio.includes(Buffer.from('filename="live-voice.wav"'))) {
                assert.ok(audio.includes(Buffer.from('RIFF')));
                previews++;
                return route.fulfill({ json: { text: 'Live words in the field.' } });
            }
            transcriptions++;
            return route.fulfill({ json: { text: 'Front elevation. Downspout is aluminum and painted.' } });
        });
        await page.evaluate(() => {
            localStorage.setItem('chatgpt_api_key', 'sk-test');
        });
        await page.reload();
        await page.locator('#savedFieldNotes').getByText(/Downspout is aluminum and painted/).waitFor();
        await page.evaluate(() => { window.speechFailure = 'network'; });
        await page.getByRole('button', { name: 'Start voice note', exact: true }).tap();
        await page.getByRole('button', { name: 'Record voice note', exact: true }).tap();
        await page.getByText('Recording on this device…').waitFor();
        await page.getByRole('button', { name: 'Stop voice note', exact: true }).tap();
        await page.waitForFunction(() => Object.values(InspectionStore.get().observations)
            .filter(note => note.audioKey && note.details.includes('aluminum and painted')).length === 2);
        assert.equal(transcriptions, 2);

        // The browser returns no words when the user pauses with the camera open.
        await page.reload();
        await page.evaluate(() => { window.speechFailure = 'empty-on-stop'; });
        await page.getByRole('button', { name: 'Open camera' }).tap();
        await page.getByText('Listening…', { exact: true }).waitFor();
        await page.waitForFunction(() => window.cameraAudioStarted);
        await page.waitForFunction(() => document.getElementById('voiceText').value.includes('Live words in the field.'));
        assert.ok(previews >= 1);
        assert.equal(transcriptions, 2);
        await page.getByRole('button', { name: 'Take photo', exact: true }).tap();
        await page.locator('#progressText').getByText('1 photo captured', { exact: true }).waitFor();
        await page.getByRole('button', { name: 'Stop voice note', exact: true }).tap();
        await page.getByText('Voice note transcribed and saved.').waitFor();
        await page.locator('#cameraPanel').waitFor();
        assert.equal(await page.evaluate(() => window.microphoneTracks.every(track => track.readyState === 'ended')), true);
        const photoAudio = await page.evaluate(async () => {
            const record = InspectionStore.get();
            const photo = Object.values(record.photos)[0];
            const note = record.observations[photo.fieldCaptureNoteId];
            const audio = note?.audioKey && await InspectionStore.readStoredAsset(note.audioKey);
            return audio instanceof Blob && audio.size > 0 && note.details.includes('aluminum and painted');
        });
        assert.equal(photoAudio, true);
        assert.equal(transcriptions, 3);
        assert.equal(await page.evaluate(() => Object.values(InspectionStore.get().observations)
            .some(note => note.details?.includes('Live words in the field.'))), false);

        await page.evaluate(() => { window.cameraAudioStarted = false; });
        await start.tap();
        await page.waitForFunction(() => window.cameraAudioStarted);
        await page.evaluate(() => {
            window.endEmptySpeech();
            window.endEmptySpeech();
            window.endEmptySpeech();
        });
        await page.getByText(/Recording audio\. The full transcript is saved/).waitFor();
        assert.equal(await page.evaluate(() => window.microphoneTracks.some(track => track.readyState === 'live')), true);
        await page.getByRole('button', { name: 'Stop voice note', exact: true }).tap();
        await page.getByText('Voice note transcribed and saved.').waitFor();
        assert.equal(await page.evaluate(() => window.microphoneTracks.every(track => track.readyState === 'ended')), true);
        assert.equal(transcriptions, 4);
        console.log('Microphone denial is distinguished from a speech-service failure, and local recording works.');
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
