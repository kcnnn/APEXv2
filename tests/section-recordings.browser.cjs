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
        const base = process.env.APEX_TEST_URL || 'http://127.0.0.1:8000';
        await page.goto(base + '/inspection-capture.html');
        await page.locator('#typeOpeningNote').click();
        await page.locator('#openingText').fill('I am inspecting hail at the front elevation.');
        await page.locator('#openingFallback button').click();
        const picker = page.locator('#sectionPicker');
        assert.equal(await picker.inputValue(), 'front');

        // The name of this new section is known only to the queued recording.
        await page.context().setOffline(true);
        await page.locator('#newCaptureSection').click();
        await page.getByText('Recording on this device…', { exact: true }).waitFor();
        const unnamed = await picker.inputValue();
        await page.locator('#shutter').click();
        await page.locator('#progressText').getByText('1 photo captured').waitFor();
        await page.locator('#shutter').click();
        await page.locator('#progressText').getByText('2 photos captured').waitFor();
        await page.locator('#closeCamera').click();
        await page.getByText('Voice recording saved on this device.').waitFor();
        const queued = await page.evaluate(() => Object.values(InspectionStore.get().observations)
            .find(note => note.audioPending));
        assert.equal(queued.fieldCaptureShot, unnamed);
        assert.deepEqual(queued.cameraShots.map(shot => shot.target), [unnamed, unnamed]);

        // Reconnect in a different section. The late result must not move it.
        await picker.selectOption('front');
        const words = ['This is the rear elevation overview.', 'Window close-up of glazing bead damage.'];
        const segments = queued.cameraShots.map((shot, i) => ({ start: shot.at / 1000, text: words[i] }));
        await page.route('https://api.openai.com/v1/audio/transcriptions', route =>
            route.fulfill({ json: { text: words.join(' '), segments } }));
        await page.route('https://api.openai.com/v1/responses', route => route.fulfill({ status: 503 }));
        await page.evaluate(() => localStorage.setItem('chatgpt_api_key', 'sk-test'));
        await page.context().setOffline(false);
        await page.waitForFunction(id => InspectionStore.get().observations[id]?.audioPending === false, queued.id);
        await page.reload();

        const record = await page.evaluate(() => InspectionStore.get());
        assert.equal(await picker.inputValue(), 'front');
        assert.deepEqual(record.notes.fieldCapture.sectionOrder, ['front', 'rear']);
        const photos = Object.values(record.photos);
        assert.deepEqual(photos.map(photo => photo.label), [
            'Elevation · Rear · Overview', 'Elevation · Rear · Window · Glazing bead damage · Close-up'
        ]);
        assert.equal(photos[0].fieldCaptureNoteId, queued.id);
        assert.deepEqual(record.observations[queued.id].cameraShots,
            queued.cameraShots.map(shot => ({ ...shot, target: 'rear' })));
        for (const [i, photo] of photos.entries()) {
            const note = record.observations[photo.fieldCaptureNoteId];
            assert.equal(photo.fieldCaptureShot, 'rear');
            assert.equal(note.fieldCaptureShot, 'rear');
            assert.equal(note.details, words[i]);
            assert.equal(note.fieldCaptureBatch, queued.cameraShots[i].batch);
            assert.equal(photo.fieldCaptureBatch, note.fieldCaptureBatch);
        }
        await picker.selectOption('rear');
        assert.deepEqual(await page.locator('#savedFieldNotes p').allTextContents(), words);
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
