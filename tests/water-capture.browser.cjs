const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
    const browser = await chromium.launch({
        ...(process.env.APEX_CHROMIUM ? { executablePath: process.env.APEX_CHROMIUM } : { channel: 'chrome' }),
        args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
    });
    try {
        const page = await browser.newPage({ viewport: { width: 390, height: 720 } });
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.addInitScript(() => {
            localStorage.setItem('chatgpt_api_key', 'sk-test');
            window.SpeechRecognition = class {
                start() {
                    this.onstart();
                    window.narrate = text => this.onresult({
                        results: [Object.assign([{ transcript: text }], { isFinal: true })]
                    });
                }
                stop() { this.onend(); }
            };
        });
        let readable = false;
        await page.route('https://api.openai.com/v1/responses', route => {
            const request = route.request().postDataJSON();
            if (request.input[0].content[0].text === 'Expected subject: Risk') {
                return route.fulfill({ json: { output_text: '{"issue":""}' } });
            }
            const evidence = JSON.parse(request.input[0].content[1].text);
            assert.match(request.instructions, /moisture meter display with a legible reading/i);
            assert.ok(request.text.format.schema.properties.waterEvidence.items.enum.includes('texture'));
            const tags = evidence.capturePurpose === 'water-moisture' ? (readable ? ['moisture'] : [])
                : ['water-baseboard', 'water-casing'].includes(evidence.capturePurpose)
                    ? [evidence.capturePurpose.slice('water-'.length)]
                    : ['cabinet-present', 'baseboard-present', 'wall-present'];
            return route.fulfill({ json: { output_text: JSON.stringify({
                issue: '', view: '', subject: '',
                waterEvidence: tags, downspoutVisible: false, downspoutSizeInches: null, documentedDamage: []
            }) } });
        });
        await page.goto((process.env.APEX_TEST_URL || 'http://127.0.0.1:8000') + '/inspection-capture.html');
        await page.getByRole('button', { name: 'Type opening note' }).click();
        await page.getByLabel('Opening note', { exact: true }).fill('Water loss from a leaking supply line under the hall bathroom sink.');
        await page.getByRole('button', { name: 'Use this note' }).click();
        await page.getByRole('button', { name: 'Open camera' }).click();
        await page.getByRole('button', { name: 'Take Risk photo' }).click();
        await page.getByRole('button', { name: 'Open camera' }).click();
        await page.getByText('Listening…', { exact: true }).waitFor();
        await page.evaluate(() => window.narrate('This is the hall bathroom overview.'));
        await page.getByRole('button', { name: 'Take photo', exact: true }).click();
        await page.getByRole('button', { name: 'Close camera' }).click();

        const followups = page.locator('#fieldFollowups');
        for (const prompt of [/reported leak source/, /moisture meter/, /cabinet hinge/, /drawer box/, /baseboard profile/, /door casing profile/, /wall texture/]) {
            await followups.getByRole('button', { name: prompt }).waitFor();
        }
        assert.equal(await followups.getByRole('button', { name: /room overview/ }).count(), 0);
        await followups.getByRole('button', { name: /Hall bathroom · .*wall texture/ }).waitFor();
        const moisture = followups.getByRole('button', { name: /moisture meter/ });
        await moisture.click();
        await page.locator('#cameraPanel').waitFor();
        await page.getByRole('button', { name: 'Take photo', exact: true }).click();
        await page.waitForFunction(() => Object.values(InspectionStore.get().photos).some(photo =>
            photo.fieldCaptureTask === 'water-moisture' &&
            Array.isArray(InspectionStore.get().notes['fieldPhotoReview:' + photo.revision]?.waterEvidence)));
        await moisture.waitFor();
        readable = true;
        await moisture.click();
        await page.getByRole('button', { name: 'Take photo', exact: true }).click();
        await page.waitForFunction(() => Object.values(InspectionStore.get().notes).some(check =>
            check?.waterEvidence?.includes('moisture')));
        await followups.getByRole('button', { name: /baseboard profile/ }).click();
        await page.getByRole('button', { name: 'Take photo', exact: true }).click();
        await page.waitForFunction(() => Object.values(InspectionStore.get().notes).some(check =>
            check?.waterEvidence?.includes('baseboard')));
        await page.getByRole('button', { name: 'Review', exact: true }).click();
        const review = page.locator('#reviewFollowups');
        await review.getByRole('button', { name: /Hall bathroom · .*door casing profile/ }).click();
        await page.getByRole('button', { name: 'Take photo', exact: true }).click();
        await page.waitForFunction(() => Object.values(InspectionStore.get().notes).some(check =>
            check?.waterEvidence?.includes('casing')));
        await page.getByRole('button', { name: 'Review', exact: true }).click();
        assert.equal(await review.getByRole('button', { name: /baseboard profile|door casing profile/ }).count(), 0);
        await page.locator('#reviewThumbnails').getByRole('button', { name: 'Hall bathroom · Overview' }).waitFor();
        await page.locator('#reviewFollowups').getByRole('button', { name: /Hall bathroom · .*wall texture/ }).waitFor();
        assert.equal(await page.locator('#reviewFollowups').getByRole('button', { name: /moisture meter/ }).count(), 0);
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
