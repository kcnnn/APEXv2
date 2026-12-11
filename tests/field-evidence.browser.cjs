const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
    const browser = await chromium.launch({
        ...(process.env.APEX_CHROMIUM ? { executablePath: process.env.APEX_CHROMIUM } : { channel: 'chrome' }),
        args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
    });
    try {
        const page = await browser.newPage({ viewport: { width: 390, height: 720 } });
        const transcript = 'No hail damage mechanical damage to bottom right corner of metal door Downspout is plastic and painted';
        await page.addInitScript(note => {
            window.SpeechRecognition = class {
                start() { this.onstart(); }
                stop() {
                    this.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: note }], { isFinal: true })] });
                    this.onend();
                }
            };
        }, transcript);
        const requests = [];
        const elevationImageCounts = [];
        let rejectNext = true;
        let focusedChecks = 0;
        await page.route('https://api.openai.com/v1/responses', route => {
            const { instructions, input, text: format } = route.request().postDataJSON();
            if (instructions.startsWith('Look only for an identifiable downspout')) {
                focusedChecks++;
                assert.equal(input[0].content.length, 3);
                const text = JSON.stringify({ downspoutVisible: true, evidence: 'An elbow connects to a vertical drainpipe.' });
                return route.fulfill({ json: { output_text: text } });
            }
            assert.equal(format.format.type, 'json_schema');
            if (rejectNext) {
                rejectNext = false;
                return route.fulfill({ status: 429, body: '{}' });
            }
            assert.match(instructions, /tape or ruler and both measurement endpoints are legible/);
            const evidence = JSON.parse(input[0].content[1].text);
            requests.push(evidence);
            elevationImageCounts.push(input[0].content.filter(block => block.type === 'input_image').length);
            const rightOverview = evidence.location === 'Right elevation';
            const text = JSON.stringify({
                issue: '', view: rightOverview ? 'Overview' : 'Close-up', subject: rightOverview ? '' : 'Downspout',
                downspoutVisible: !rightOverview,
                downspoutSizeInches: evidence.capturePurpose === 'measurement' ? 2.5 : null,
                documentedDamage: evidence.capturePurpose === 'damage' ? evidence.reportedDamage : []
            });
            return route.fulfill({ json: { output: [{ content: [{ type: 'output_text', text: '```json\n' + text + '\n```' }] }] } });
        });
        const url = (process.env.APEX_TEST_URL || 'http://127.0.0.1:8000') + '/inspection-capture.html';
        await page.goto(url);
        await page.evaluate(() => {
            InspectionStore.note('fieldCapture', { loss: 'hail', active: 'right', taps: 0, ai: true });
            localStorage.setItem('chatgpt_api_key', 'sk-test');
        });
        await page.reload();
        const shutter = page.getByRole('button', { name: 'Take photo' });
        const measurement = page.getByRole('button', { name: 'Take a close-up of the downspout with a readable tape measure.' });
        await page.getByRole('button', { name: 'Open camera' }).click();
        await shutter.click();
        await page.getByText('OpenAI is limiting photo checks.').waitFor();
        await page.getByRole('button', { name: 'Retry photo checks' }).click();
        await measurement.waitFor();
        assert.equal(focusedChecks, 1);
        await page.getByText('Note the downspout material (aluminum, plastic, steel, or other) and whether it is painted.', { exact: true }).waitFor();
        assert.equal(elevationImageCounts[0], 3);

        await page.getByRole('button', { name: 'Front elevation', exact: true }).click();
        await page.getByRole('button', { name: 'Start voice note' }).click();
        await page.getByRole('button', { name: 'Stop voice note' }).click();
        const damage = page.getByRole('button', { name: 'Take a close-up of the mechanical damage at the bottom right corner of the door.' });
        await page.locator('#savedFieldNotes').getByText(transcript, { exact: true }).waitFor();
        assert.equal(await page.getByText(/Note the downspout material/).count(), 0);
        assert.equal(await page.getByText('Note whether the downspout is painted.', { exact: true }).count(), 0);
        await damage.waitFor();
        await measurement.waitFor();
        await page.reload();
        await page.locator('#savedFieldNotes').getByText(transcript, { exact: true }).waitFor();
        await damage.click();
        await page.locator('#cameraPanel').waitFor({ state: 'visible' });
        await damage.waitFor({ state: 'hidden' });
        await shutter.click();
        await page.waitForFunction(() => Object.values(InspectionStore.get().notes)
            .some(check => check?.documentedDamage?.length && check.subjectId === 'front'));
        await damage.waitFor({ state: 'hidden' });
        await measurement.click();
        await page.locator('#cameraPanel').waitFor({ state: 'visible' });
        await shutter.click();
        await page.waitForFunction(() => Object.values(InspectionStore.get().photos)
            .some(photo => photo.guidedLabel === 'Front elevation · 2.5-inch downspout · Measurement'));
        await measurement.waitFor({ state: 'hidden' });
        assert.ok(requests.some(request => request.location === 'Right elevation' && !request.inspectorNotes));
        assert.ok(requests.some(request => request.capturePurpose === 'damage' && request.inspectorNotes.includes(transcript)));
        await page.getByRole('button', { name: 'Review', exact: true }).click();
        await page.getByRole('button', { name: /Right elevation · Take a close-up of the downspout/ }).waitFor();
        assert.equal(await page.getByRole('button', { name: /Front elevation · Take a close-up of the downspout/ }).count(), 0);
        console.log('Saved dictation, visually detected downspouts, damage prompts, and verified measurement passed.');
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
