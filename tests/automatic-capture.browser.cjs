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
                    window.endRecognition = error => {
                        if (error) this.onerror({ error });
                        this.onend();
                    };
                    const results = [];
                    window.deliverDictation = (text, isFinal = false) => {
                        const result = Object.assign([{ transcript: text }], { isFinal });
                        if (results.at(-1)?.isFinal === false) results.pop();
                        results.push(result);
                        this.onresult({ results });
                    };
                }
                stop() { this.onend(); }
            };
        });
        await page.route('https://api.openai.com/v1/responses', route => {
            const request = route.request().postDataJSON();
            if (request.text?.format?.name === 'inspection_section_check') {
                return route.fulfill({ json: { output_text: JSON.stringify({ signals: [] }) } });
            }
            const { instructions, input } = request;
            if (instructions.startsWith('Look only for an identifiable downspout')) {
                return route.fulfill({ json: { output_text: '{"downspoutVisible":false,"evidence":""}' } });
            }
            if (input[0].content[0].text === 'Expected subject: Risk') {
                return route.fulfill({ json: { output_text: '{"issue":""}' } });
            }
            const evidence = JSON.parse(input[0].content[1].text);
            if (evidence.location === 'Elevation · Rear') {
                return route.fulfill({ json: { output_text: '{"issue":"","view":"Overview","subject":"","downspoutVisible":false,"downspoutSizeInches":null,"documentedDamage":[]}' } });
            }
            assert.equal(evidence.location, 'Elevation · Front');
            const isDoor = /door/i.test(evidence.inspectorNotes);
            return route.fulfill({ json: { output_text: JSON.stringify({
                issue: '', view: isDoor ? 'Close-up' : 'Overview', subject: isDoor ? 'Door' : '',
                downspoutVisible: false, downspoutSizeInches: null, documentedDamage: []
            }) } });
        });
        const url = (process.env.APEX_TEST_URL || 'http://127.0.0.1:8000') + '/inspection-capture.html';
        await page.goto(url);
        // Resume an older inspection. The explicit old selection must not become the new default.
        await page.evaluate(() => {
            InspectionStore.note('fieldCapture', { loss: 'hail', active: 'rear', taps: 0 });
        });
        await page.reload();
        const locationMenu = page.locator('#photoLocations');
        assert.equal(await locationMenu.evaluate(menu => menu.open), false);
        await page.evaluate(() => localStorage.setItem('chatgpt_api_key', 'sk-test'));

        await page.getByRole('button', { name: 'Open camera' }).click();
        const shutter = page.getByRole('button', { name: 'Take photo', exact: true });
        await page.getByText('Listening…', { exact: true }).waitFor();
        await page.evaluate(() => window.endRecognition('no-speech'));
        await page.getByText('Listening…', { exact: true }).waitFor();
        const noteField = page.getByRole('textbox', { name: 'Field note' });
        await page.evaluate(() => window.deliverDictation('Front elevation'));
        assert.equal(await noteField.inputValue(), 'Front elevation');
        await shutter.click();
        await page.locator('#progressText').getByText('1 photo captured').waitFor();
        // Finish the first phrase late, immediately before the next subject.
        await new Promise(resolve => setTimeout(resolve, 400));
        await page.evaluate(() => {
            window.deliverDictation('Front elevation. This is the overview.', true);
            window.endRecognition();
        });
        await page.getByText('Listening…', { exact: true }).waitFor();
        await page.evaluate(() => window.deliverDictation('Here is the front door. The door has mechanical damage.', true));
        await shutter.click();
        await page.locator('#progressText').getByText('2 photos captured').waitFor();
        assert.match(await noteField.inputValue(), /overview.*front door/);
        await page.getByRole('button', { name: 'Close camera' }).click();
        await page.getByText('Voice note saved.', { exact: true }).waitFor();
        await page.getByRole('button', { name: 'Start voice note' }).waitFor();
        const [overview, door] = await page.evaluate(() => Object.values(InspectionStore.get().photos).map(photo => ({
            label: photo.label, transcript: InspectionStore.get().observations[photo.fieldCaptureNoteId]?.details
        })));
        assert.deepEqual(overview, { label: 'Elevation · Front · Overview', transcript: 'Front elevation. This is the overview.' });
        assert.deepEqual(door, { label: 'Elevation · Front · Door · Mechanical damage', transcript: 'Here is the front door. The door has mechanical damage.' });
        await page.waitForFunction(() => Object.values(InspectionStore.get().photos).at(-1).guidedLabel === 'Elevation · Front · Door · Mechanical damage · Close-up');

        await page.getByRole('button', { name: 'Open camera' }).click();
        await page.evaluate(() => window.deliverDictation('There is chipped paint.', true));
        await shutter.click();
        await page.getByRole('button', { name: 'Close camera' }).click();
        await page.getByText(/Where were these photos taken/).waitFor();
        await page.getByRole('button', { name: 'Start voice note' }).click();
        await page.evaluate(() => window.deliverDictation('Rear elevation.', true));
        await page.getByRole('button', { name: 'Stop voice note' }).click();
        await page.getByText(/Where were these photos taken/).waitFor({ state: 'hidden' });
        const labels = await page.evaluate(() => Object.values(InspectionStore.get().photos).map(photo => photo.label));
        assert.deepEqual(labels, ['Elevation · Front · Overview', 'Elevation · Front · Door · Mechanical damage', 'Elevation · Rear']);
        assert.equal(await locationMenu.evaluate(menu => menu.open), false);
        let offlineSegments;
        await page.route('https://api.openai.com/v1/audio/transcriptions', route => {
            assert.match(route.request().postData().toString(), /whisper-1/);
            return route.fulfill({ json: {
                text: offlineSegments.map(segment => segment.text).join(' '),
                segments: offlineSegments
            } });
        });
        await page.evaluate(async () => {
            await navigator.serviceWorker.ready;
            localStorage.setItem('apex_field_capture_preferences_v1', '{"aiVoice":false}');
        });
        await page.waitForFunction(() => navigator.serviceWorker.controller);
        await page.context().setOffline(true);
        await page.reload();
        await page.getByRole('button', { name: 'Open camera' }).click();
        await page.getByText('Recording on this device…').waitFor();
        await shutter.click();
        await page.locator('#progressText').getByText('4 photos captured').waitFor();
        await shutter.click();
        await page.locator('#progressText').getByText('5 photos captured').waitFor();
        await page.getByRole('button', { name: 'Close camera' }).click();
        await page.getByText('Voice recording saved on this device.').waitFor();
        const offlineShots = await page.evaluate(() => Object.values(InspectionStore.get().observations)
            .find(note => note.audioPending).cameraShots);
        offlineSegments = [
            { start: offlineShots[0].at / 1000, text: 'Front elevation, overview.' },
            { start: offlineShots[1].at / 1000, text: 'Here is the front door.' }
        ];
        await page.reload();
        await page.context().setOffline(false);
        await page.waitForFunction(() => {
            const record = InspectionStore.get();
            const [offlineOverview, offlineDoor] = Object.values(record.photos).slice(-2);
            return offlineOverview?.label === 'Elevation · Front · Overview' &&
                offlineDoor?.label === 'Elevation · Front · Door' &&
                record.observations[offlineOverview.fieldCaptureNoteId]?.audioPending === false &&
                record.observations[offlineDoor.fieldCaptureNoteId]?.details === 'Here is the front door.';
        });
        assert.deepEqual(errors, []);
        console.log('Live text, automatic photo batches, and spoken location clarification passed.');
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
