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
            window.SpeechRecognition = class {
                start() {
                    this.onstart();
                    window.deliverDictation = (text, isFinal = false) => {
                        this.onresult({ results: [Object.assign([{ transcript: text }], { isFinal })] });
                    };
                }
                stop() { this.onend(); }
            };
        });
        await page.route('https://api.openai.com/v1/responses', route => {
            const { instructions, input } = route.request().postDataJSON();
            if (instructions.startsWith('Look only for an identifiable downspout')) {
                return route.fulfill({ json: { output_text: '{"downspoutVisible":false,"evidence":""}' } });
            }
            if (input[0].content[0].text === 'Expected subject: Risk') {
                return route.fulfill({ json: { output_text: '{"issue":""}' } });
            }
            const evidence = JSON.parse(input[0].content[1].text);
            if (evidence.location === 'Rear elevation') {
                return route.fulfill({ json: { output_text: '{"issue":"","view":"Overview","subject":"","downspoutVisible":false,"downspoutSizeInches":null,"documentedDamage":[]}' } });
            }
            assert.equal(evidence.location, 'Front elevation');
            assert.match(evidence.inspectorNotes, /door has mechanical damage/i);
            return route.fulfill({ json: { output_text: JSON.stringify({
                issue: '', view: 'Close-up', subject: 'Door', downspoutVisible: false,
                downspoutSizeInches: null, documentedDamage: []
            }) } });
        });
        const url = (process.env.APEX_TEST_URL || 'http://127.0.0.1:8000') + '/inspection-capture.html';
        await page.goto(url);
        // Resume an older inspection. The explicit old selection must not become the new default.
        await page.evaluate(() => {
            InspectionStore.note('fieldCapture', { loss: 'hail', active: 'rear', taps: 0 });
        });
        await page.reload();
        await page.getByRole('button', { name: 'Open camera' }).click();
        await page.getByRole('button', { name: 'Take Risk photo', exact: true }).click();
        await page.locator('#progressText').getByText('1 photo captured').waitFor();
        const locationMenu = page.locator('#photoLocations');
        assert.equal(await locationMenu.evaluate(menu => menu.open), false);
        await page.evaluate(() => localStorage.setItem('chatgpt_api_key', 'sk-test'));

        await page.getByRole('button', { name: 'Open camera' }).click();
        const shutter = page.getByRole('button', { name: 'Take photo', exact: true });
        await shutter.click();
        await page.locator('#progressText').getByText('2 photos captured').waitFor();
        const start = page.getByRole('button', { name: 'Start voice note' });
        const stop = page.getByRole('button', { name: 'Stop voice note' });
        await start.click();
        const noteField = page.getByRole('textbox', { name: 'Field note' });
        await page.evaluate(() => window.deliverDictation('Front elevation'));
        assert.equal(await noteField.inputValue(), 'Front elevation');
        await shutter.click();
        await page.locator('#progressText').getByText('3 photos captured').waitFor();
        const transcript = 'Front elevation, no hail damage. The door has mechanical damage.';
        await page.evaluate(note => window.deliverDictation(note, true), transcript);
        assert.equal(await noteField.inputValue(), transcript);
        await stop.click();
        await page.getByText('Voice note saved.', { exact: true }).waitFor();
        assert.equal(await noteField.inputValue(), transcript);
        const firstLabels = await page.evaluate(() => Object.values(InspectionStore.get().photos).map(photo => photo.label));
        assert.deepEqual(firstLabels, ['Risk', 'Front elevation', 'Front elevation']);
        await page.waitForFunction(() => Object.values(InspectionStore.get().photos)
            .filter(photo => photo.guidedLabel === 'Front elevation · Door · Close-up').length === 2);

        // Another capture stays unlocated until the adjuster describes that group.
        await shutter.click();
        await page.locator('#progressText').getByText('4 photos captured').waitFor();
        await start.click();
        await page.evaluate(() => window.deliverDictation('There is chipped paint.', true));
        await stop.click();
        await page.getByText(/Where were these photos taken/).waitFor();
        await start.click();
        await page.evaluate(() => window.deliverDictation('Rear elevation.', true));
        await stop.click();
        await page.getByText(/Where were these photos taken/).waitFor({ state: 'hidden' });
        const labels = await page.evaluate(() => Object.values(InspectionStore.get().photos).map(photo => photo.label));
        assert.deepEqual(labels, ['Risk', 'Front elevation', 'Front elevation', 'Rear elevation']);
        assert.equal(await locationMenu.evaluate(menu => menu.open), false);
        await page.route('https://api.openai.com/v1/audio/transcriptions', route =>
            route.fulfill({ json: { text: 'Front elevation. The door has mechanical damage.' } }));
        await page.evaluate(async () => {
            await navigator.serviceWorker.ready;
            InspectionStore.setFieldCapturePreferences({ aiVoice: true });
        });
        await page.waitForFunction(() => navigator.serviceWorker.controller);
        await page.context().setOffline(true);
        await page.reload();
        await page.getByRole('button', { name: 'Open camera' }).click();
        await shutter.click();
        await page.locator('#progressText').getByText('5 photos captured').waitFor();
        await start.click();
        await page.getByText('Recording on this device…').waitFor();
        await stop.click();
        await page.getByText('Voice recording saved on this device.').waitFor();
        await page.reload();
        await page.context().setOffline(false);
        await page.waitForFunction(() => {
            const record = InspectionStore.get();
            const latest = Object.values(record.photos).at(-1);
            return latest?.label === 'Front elevation' && latest.fieldCaptureNoteId &&
                record.observations[latest.fieldCaptureNoteId]?.audioPending === false;
        });
        assert.deepEqual(errors, []);
        console.log('Live text, automatic photo batches, and spoken location clarification passed.');
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
