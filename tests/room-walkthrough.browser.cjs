const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
    const browser = await chromium.launch({
        ...(process.env.APEX_CHROMIUM ? { executablePath: process.env.APEX_CHROMIUM } : { channel: 'chrome' }),
        args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
    });
    try {
        const page = await browser.newPage({ viewport: { width: 390, height: 720 }, isMobile: true, hasTouch: true });
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.addInitScript(() => {
            localStorage.setItem('chatgpt_api_key', 'sk-test');
            window.speechStarts = 0;
            window.SpeechRecognition = class {
                start() {
                    this.onstart();
                    window.speechStarts++;
                    const results = [];
                    window.say = text => {
                        results.push(Object.assign([{ transcript: text }], { isFinal: true }));
                        this.onresult({ results });
                    };
                }
                stop() { this.onend(); }
            };
        });
        const caption = 'Bathroom · Drywall · Texture';
        const checks = [];
        await page.route('https://api.openai.com/**', route => {
            if (!route.request().url().endsWith('/responses')) return route.fulfill({ json: { text: '' } });
            const request = route.request().postDataJSON();
            if (request.text?.format?.name === 'inspection_section_check') {
                return route.fulfill({ json: { output_text: JSON.stringify({ signals: [] }) } });
            }
            if (request.text?.format?.name !== 'inspection_photo_check') return route.fulfill({ status: 503 });
            const evidence = JSON.parse(request.input[0].content[1].text);
            checks.push(evidence);
            const detail = evidence.capturePurpose === 'water-texture';
            return route.fulfill({ json: { output_text: JSON.stringify({
                issue: '', documentedDamage: [], downspoutVisible: false, downspoutSizeInches: null,
                subject: detail ? 'Wall texture' : '', view: detail ? 'Close-up' : 'Overview',
                waterArea: '', waterFraming: detail ? 'detail' : 'room-context',
                waterEvidence: detail ? ['texture'] : ['overview', 'wall-present']
            }) } });
        });
        const base = process.env.APEX_TEST_URL || 'http://127.0.0.1:8000';
        await page.goto(base + '/inspection-capture.html');
        await page.locator('#typeOpeningNote').tap();
        await page.locator('#openingText').fill('I am inspecting a water loss.');
        await page.locator('#openingFallback button').tap();
        await page.locator('#newCaptureSection').tap();
        const shutter = page.locator('#shutter');
        const mic = page.locator('#voice');
        const field = page.locator('#voiceText');
        const start = page.getByRole('button', { name: 'Start voice note', exact: true });
        const listening = page.getByRole('button', { name: 'Stop voice note', exact: true });
        const say = async text => {
            await listening.waitFor();
            await page.evaluate(words => window.say(words), text);
            assert.ok((await field.inputValue()).includes(text));
        };
        const action = page.locator('#cameraInfo #cameraFollowup').filter({ hasText: /texture/i });
        const texture = page.locator('#fieldFollowups button').filter({ hasText: /texture/i });
        await page.locator('#shutter:enabled').waitFor();
        assert.ok(await page.locator('#newSectionDialog').isHidden());
        assert.ok(await page.locator('#nameCaptureSection').isVisible());
        const overview = 'This is the bathroom overview.';
        await say(overview);
        await page.locator('#cameraTarget').getByText('Bathroom', { exact: true }).waitFor();
        assert.equal(await page.locator('#sectionPicker').inputValue(), 'water-bathroom');
        assert.ok(await page.locator('#nameCaptureSection').isHidden());
        assert.ok(await action.isHidden());
        await shutter.tap();

        // Only the photo mentions a wall. The actionable reminder must be visible
        // at the bottom without scrolling, leaving the original mic session live.
        await action.waitFor();
        assert.ok(await page.locator('.capture-details').isHidden());
        assert.equal(checks[0].location, 'Bathroom');
        assert.ok(await action.evaluate(button => {
            const { x, y, width, height } = button.getBoundingClientRect();
            return y > innerHeight / 2 && y + height <= innerHeight &&
                button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
        }));
        await action.tap();
        await page.locator('#cameraTarget').getByText(/texture/i).waitFor();
        assert.equal(await page.evaluate(() => window.speechStarts), 1);
        const closeUp = 'Here is the close-up.';
        await say(closeUp);
        await shutter.tap();
        await page.waitForFunction(() => {
            const record = InspectionStore.get();
            const photo = Object.values(record.photos)[1];
            return photo && record.notes['fieldPhotoReview:' + photo.revision]?.waterEvidence?.includes('texture');
        });
        assert.equal(checks.find(item => item.capturePurpose === 'water-texture').provisionalLabel, caption);
        assert.ok(await shutter.isEnabled() && await listening.isVisible());
        assert.ok(await action.isHidden());
        assert.equal(await texture.count(), 0);
        await mic.tap();
        await start.tap();
        const vanity = 'There is a vanity with drawers.';
        await say(vanity);
        // No photo mentions a vanity. This reminder must come from live narration.
        await page.locator('#cameraFollowup').filter({ hasText: /hinge/i }).waitFor();
        assert.ok(await listening.isVisible() && await page.locator('.capture-details').isHidden());
        await mic.tap();
        await start.waitFor();
        await page.locator('#closeCamera').tap();
        await page.locator('#openCamera').tap();
        const last = 'The floor is dry.';
        await say(last);
        for (const text of [overview, closeUp, vanity, last]) assert.ok((await field.inputValue()).includes(text));
        await shutter.tap();
        await page.locator('#progressText').getByText('3 photos captured').waitFor();
        await page.locator('#closeCamera').tap();
        await start.waitFor();
        await page.reload();
        const record = await page.evaluate(() => InspectionStore.get());
        const photos = Object.values(record.photos);
        assert.deepEqual(photos.map(photo => photo.fieldCaptureShot), Array(3).fill('water-bathroom'));
        assert.equal(photos[1].guidedLabel || photos[1].label, caption);
        assert.equal(record.observations[photos[1].fieldCaptureNoteId].details, closeUp);
        assert.deepEqual(Object.values(record.observations).filter(note => note.fieldCaptureShot === 'water-bathroom')
            .map(note => note.details), [overview, closeUp, vanity, last]);
        await page.locator('#reviewButton').tap();
        await page.locator('#reviewThumbnails').getByText(caption, { exact: true }).waitFor();
        assert.equal(await page.locator('#reviewFollowups button').filter({ hasText: /texture/i }).count(), 0);
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
