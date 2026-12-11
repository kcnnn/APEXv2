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
        await page.route('https://api.openai.com/v1/responses', route => {
            const { instructions, input } = route.request().postDataJSON();
            assert.match(instructions, /tape or ruler and both measurement endpoints are legible/);
            const evidence = JSON.parse(input[0].content[1].text);
            requests.push(evidence);
            elevationImageCounts.push(input[0].content.filter(block => block.type === 'input_image').length);
            const text = JSON.stringify({
                issue: '', view: 'Close-up', subject: 'Downspout', downspoutVisible: true,
                downspoutSizeInches: evidence.capturePurpose === 'measurement' ? 2.5 : null,
                documentedDamage: evidence.capturePurpose === 'damage' ? evidence.reportedDamage : []
            });
            return route.fulfill({ json: { output: [{ content: [{ type: 'output_text', text }] }] } });
        });
        const url = (process.env.APEX_TEST_URL || 'http://127.0.0.1:8000') + '/inspection-capture.html';
        await page.goto(url);
        await page.evaluate(() => {
            InspectionStore.note('fieldCapture', { loss: 'hail', active: 'right', taps: 0, ai: true });
            localStorage.setItem('chatgpt_api_key', 'sk-test');
        });
        await page.reload();
        const shutter = page.getByRole('button', { name: 'Take photo' });
        const measurement = page.getByRole('button', { name: 'Photograph the downspout with a readable tape measure.' });
        await page.getByRole('button', { name: 'Open camera' }).click();
        await shutter.click();
        await measurement.waitFor();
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
        await damage.waitFor({ state: 'hidden' });
        await shutter.click();
        await page.waitForFunction(() => Object.values(InspectionStore.get().notes)
            .some(check => check?.documentedDamage?.length && check.subjectId === 'front'));
        await damage.waitFor({ state: 'hidden' });
        await measurement.click();
        await shutter.click();
        await page.waitForFunction(() => Object.values(InspectionStore.get().photos)
            .some(photo => photo.guidedLabel === 'Front elevation · 2.5-inch downspout · Measurement'));
        await measurement.waitFor({ state: 'hidden' });
        assert.ok(requests.some(request => request.location === 'Right elevation' && !request.inspectorNotes));
        assert.ok(requests.some(request => request.capturePurpose === 'damage' && request.inspectorNotes.includes(transcript)));
        await page.getByRole('button', { name: 'Review', exact: true }).click();
        await page.getByRole('button', { name: /Right elevation · Photograph the downspout/ }).waitFor();
        assert.equal(await page.getByRole('button', { name: /Front elevation · Photograph the downspout/ }).count(), 0);
        console.log('Saved dictation, visually detected downspouts, damage prompts, and verified measurement passed.');
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
