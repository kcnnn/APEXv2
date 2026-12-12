const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
    const browser = await chromium.launch({
        ...(process.env.APEX_CHROMIUM ? { executablePath: process.env.APEX_CHROMIUM } : { channel: 'chrome' }),
        args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
    });
    try {
        const page = await browser.newPage({ viewport: { width: 375, height: 680 }, hasTouch: true, isMobile: true });
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.addInitScript(() => {
            localStorage.setItem('chatgpt_api_key', 'sk-test');
            window.SpeechRecognition = class {
                start() {
                    this.onstart();
                    window.say = text => this.onresult({ results: [Object.assign([{ transcript: text }], { isFinal: true })] });
                }
                stop() { this.onend(); }
            };
        });
        let release;
        const slowPhoto = new Promise(resolve => { release = resolve; });
        const photos = [], notes = [];
        await page.route('https://api.openai.com/**', async route => {
            if (!route.request().url().endsWith('responses')) return route.fulfill({ status: 503 });
            const request = route.request().postDataJSON();
            const reply = result => route.fulfill({ json: { output_text: JSON.stringify(result) } });
            if (request.text.format.name === 'inspection_section_check') {
                const input = JSON.parse(request.input[0].content[0].text);
                notes.push(input);
                return reply({ signals: input.notes.includes('gypsum') ? ['wall'] : [] });
            }
            if (request.text.format.name !== 'inspection_photo_check') return route.fulfill({ status: 503 });
            const evidence = JSON.parse(request.input[0].content[1].text);
            const n = photos.push(evidence);
            if (n === 1) await slowPhoto;
            // Finalized dictation may request another check of the overview.
            const detail = evidence.capturePurpose === 'water-texture';
            return reply({
                issue: detail && photos.filter(shot => shot.capturePurpose === 'water-texture').length === 1
                    ? 'Photo appears blurry' : '',
                view: detail ? 'Close-up' : 'Overview', subject: detail ? 'Wall texture' : '',
                waterEvidence: [detail ? 'texture' : 'overview'], waterFraming: detail ? 'detail' : 'room-context',
                documentedDamage: [], downspoutVisible: false, downspoutSizeInches: null, waterArea: ''
            });
        });
        const url = (process.env.APEX_TEST_URL || 'http://127.0.0.1:8000') + '/inspection-capture.html';
        await page.goto(url);
        await page.locator('#typeOpeningNote').tap();
        await page.locator('#openingText').fill('Water loss in the bathroom.');
        await page.locator('#openingFallback button').tap();
        const open = page.locator('#openCamera');
        await open.tap();
        const shutter = page.locator('#shutter');
        await shutter.tap();
        await page.locator('#progressText').getByText('1 photo captured').waitFor();
        const words = 'The gypsum board behind the towel rail is stained.';
        await page.evaluate(text => window.say(text), words);
        const action = page.locator('#cameraFollowup').filter({ hasText: /texture/i });
        await action.waitFor({ timeout: 7000 });
        assert.deepEqual(notes[0], { section: 'Bathroom', notes: words });
        assert.ok(await page.locator('#voice[data-recording]').isVisible());
        assert.ok(await page.locator('.capture-details').isHidden());
        assert.equal(await page.locator('#savedFieldNotes p').count(), 0);
        await action.tap();
        await shutter.tap();
        // The earlier overview is still waiting. This blurry detail must bring
        // back the reminder even though the model named the right subject.
        await page.waitForFunction(() => {
            const record = InspectionStore.get();
            const second = Object.values(record.photos)[1];
            return second && record.notes['fieldPhotoReview:' + second.revision]?.issue === 'Photo appears blurry';
        }, null, { timeout: 7000 });
        assert.equal(photos[1].capturePurpose, 'water-texture');
        await action.waitFor();
        release();
        await page.locator('#closeCamera').tap();
        await page.locator('#savedFieldNotes').getByText(words, { exact: true }).waitFor();
        // The same action from a closed camera launches a new camera and mic.
        const reminder = page.locator('#fieldFollowups button').filter({ hasText: /texture/i });
        await reminder.waitFor({ timeout: 5000 });
        await reminder.tap();
        await page.locator('#cameraTarget').getByText(/texture/i).waitFor();
        await page.locator('#voice[data-recording]').waitFor();
        await shutter.tap();
        await page.waitForFunction(() => {
            const record = InspectionStore.get();
            return Object.values(record.photos)[2]?.guidedLabel === 'Bathroom · Drywall · Texture';
        });
        assert.equal(await reminder.count(), 0);
        assert.ok(await action.isHidden() && await page.locator('.capture-details').isHidden());
        assert.deepEqual(errors, []);
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
