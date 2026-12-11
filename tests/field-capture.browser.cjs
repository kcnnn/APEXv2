const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
    const browser = await chromium.launch({
        ...(process.env.APEX_CHROMIUM ? { executablePath: process.env.APEX_CHROMIUM } : { channel: 'chrome' }),
        args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
    });
    try {
        const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.addInitScript(() => {
            localStorage.setItem('chatgpt_api_key', 'sk-test');
            window.SpeechRecognition = class {
                start() { this.onstart(); }
                stop() {
                    this.onresult({ resultIndex: 0, results: [
                        Object.assign([{ transcript: 'North slope, eight hits per square' }], { isFinal: true })
                    ] });
                    this.onend();
                }
            };
        });
        let aiChecks = 0;
        await page.route('https://api.openai.com/v1/responses', route => {
            aiChecks++;
            const text = JSON.stringify({ issue: 'Photo may show a different subject' });
            return route.fulfill({ json: { output: [{ content: [{ type: 'output_text', text }] }] } });
        });
        const url = (process.env.APEX_TEST_URL || 'http://127.0.0.1:8000') + '/inspection-capture.html';
        await page.goto(url);
        await page.locator('#lossType').selectOption('hail');
        await page.getByRole('button', { name: 'Open checklist' }).click();
        await page.locator('#progressText').getByText('0 of 12 captured').waitFor();
        await page.getByRole('button', { name: 'Front elevation' }).click();
        const shutter = page.getByRole('button', { name: 'Take photo' });
        await shutter.click();
        await page.locator('#progressText').getByText('1 of 12 captured').waitFor();
        await page.locator('#cameraTarget').getByText('Right elevation').waitFor();
        await shutter.click();
        await page.locator('#progressText').getByText('2 of 12 captured').waitFor();
        assert.equal(await page.evaluate(() => InspectionStore.get().notes.fieldCapture.taps), 2);
        assert.equal(aiChecks, 0);
        const voice = page.getByRole('button', { name: 'Hold to talk' });
        await voice.focus();
        await page.keyboard.down('Space');
        await page.keyboard.up('Space');
        await page.getByText('Voice note saved.').waitFor();
        const [note] = await page.evaluate(() => Object.values(InspectionStore.get().observations));
        assert.equal(note.location, 'North slope');
        assert.equal(note.hitsPerSquare, 8);
        await page.getByText('Background review settings').click();
        await page.getByRole('checkbox', { name: /Send checklist photos/ }).check();
        await page.getByRole('button', { name: 'Review', exact: true }).click();
        await page.getByRole('button', { name: /Soft metals close-up Required shot missing/ }).waitFor();
        await page.getByRole('button', { name: /Front elevation Photo may show a different subject/ }).waitFor();
        await page.getByRole('button', { name: /Right elevation Photo may show a different subject/ }).waitFor();
        assert.equal(aiChecks, 2);
        await page.getByRole('button', { name: /Hail test square Required shot missing/ }).click();
        await shutter.click();
        await page.getByRole('heading', { name: 'Field review' }).waitFor();
        await page.locator('#reviewProgress').getByText('3 of 12 captured').waitFor();
        const photos = await page.evaluate(() => Object.values(InspectionStore.get().photos));
        assert.deepEqual(photos.map(photo => photo.label), ['Front elevation', 'Right elevation', 'Hail test square']);
        await page.goto(url + '?review=1');
        await page.locator('#reviewProgress').getByText('3 of 12 captured').waitFor();
        assert.deepEqual(errors, []);
        console.log('Field capture, auto-advance, voice notes, tap count and exception review passed.');
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
