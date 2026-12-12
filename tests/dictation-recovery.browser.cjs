const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
    const browser = await chromium.launch({
        ...(process.env.APEX_CHROMIUM ? { executablePath: process.env.APEX_CHROMIUM } : { channel: 'chrome' }),
        args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
    });
    try {
        const page = await browser.newPage({ viewport: { width: 390, height: 720 }, hasTouch: true });
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.addInitScript(() => {
            window.SpeechRecognition = class {
                start() {
                    this.onstart();
                    window.say = (transcript, isFinal) => {
                        this.final = isFinal;
                        this.onresult({ results: [Object.assign([{ transcript }], { isFinal })] });
                    };
                }
                stop() {
                    // A speech service may withdraw interim results without sending a final phrase.
                    if (!this.final) this.onresult({ results: [] });
                    this.onend();
                }
            };
            window.MediaRecorder = class extends window.MediaRecorder {
                get state() { return this.running ? 'recording' : 'inactive'; }
                start() {
                    this.running = true;
                    window.microphone = this.stream.getAudioTracks()[0];
                }
                stop() {
                    this.running = false;
                    this.dispatchEvent(new BlobEvent('dataavailable', { data: new Blob([]) }));
                    this.dispatchEvent(new Event('stop'));
                }
            };
        });
        const url = (process.env.APEX_TEST_URL || 'http://127.0.0.1:8000') + '/inspection-capture.html';
        await page.goto(url);
        await page.locator('#typeOpeningNote').tap();
        await page.locator('#openingText').fill('Water loss in the hall bathroom.');
        await page.locator('#openingFallback button').tap();
        const first = 'I inspected the vanity.';
        const interim = 'The supply line is wet.';
        const retry = 'The floor is dry.';
        const field = page.locator('#voiceText');
        const voice = page.locator('#voice');
        const open = async () => {
            await page.locator('#openCamera').tap();
            await page.waitForFunction(() => window.say && window.microphone?.readyState === 'live');
        };
        const stop = async () => {
            await voice.tap();
            await page.waitForFunction(() => document.querySelector('#voice:enabled:not([data-recording])') &&
                window.microphone.readyState === 'ended');
        };
        const notes = () => page.evaluate(() => Object.values(InspectionStore.get().observations)
            .filter(note => note.fieldCaptureShot).map(note => [note.fieldCaptureShot, note.details]));
        await page.locator('#typeVoiceNote').tap();
        await field.fill(first);
        await page.locator('#voiceFallback button').tap();
        await open();
        await page.evaluate(text => window.say(text, false), interim);
        assert.equal(await field.inputValue(), first + '\n' + interim);
        await page.locator('#shutter').tap();
        await page.locator('#progressText').getByText('1 photo captured').waitFor();
        await stop();
        const expected = [['water-hall-bathroom', first], ['water-hall-bathroom', interim]];
        assert.deepEqual(await notes(), expected, await page.locator('#voiceStatus').textContent());
        assert.match(await page.locator('#voiceStatus').textContent(), /Saved live text only/);
        assert.equal(await page.evaluate(() => {
            const record = InspectionStore.get();
            return record.observations[Object.values(record.photos)[0].fieldCaptureNoteId]?.details;
        }), interim);
        assert.ok(await page.locator('#shutter').isEnabled());

        // A truly empty take must leave the saved notes intact and the mic reusable.
        await page.reload();
        await open();
        await stop();
        assert.deepEqual(await notes(), expected);
        assert.match(await page.locator('#voiceStatus').textContent(), /Tap the mic to try again/);
        await voice.tap();
        await page.waitForFunction(() => window.microphone.readyState === 'live');
        await page.evaluate(text => window.say(text, true), retry);
        await stop();
        assert.deepEqual(await notes(), [...expected, ['water-hall-bathroom', retry]]);
        assert.equal(await field.inputValue(), [first, interim, retry].join('\n'));
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
