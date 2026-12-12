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

        const transcription = 'https://api.openai.com/v1/audio/transcriptions';
        const words = ['This is the rear elevation overview.', 'Window close-up of glazing bead damage.'];
        const prompt = page.locator('#sectionPrompt');
        await page.route('https://api.openai.com/v1/responses', route => route.fulfill({ status: 503 }));
        await page.evaluate(() => localStorage.setItem('chatgpt_api_key', 'sk-test'));
        for (const [index, direction] of ['Rear', 'Left', 'Right'].entries()) {
            const target = direction.toLowerCase();
            await page.context().setOffline(true);
            await page.locator('#newCaptureSection').click();
            await page.getByText('Recording on this device…', { exact: true }).waitFor();
            const unnamed = await picker.inputValue();
            for (const count of [index * 2 + 1, index * 2 + 2]) {
                await page.locator('#shutter').click();
                await page.locator('#progressText').getByText(count + (count === 1 ? ' photo captured' : ' photos captured')).waitFor();
            }
            await page.locator('#closeCamera').click();
            await page.getByText('Voice recording saved on this device.').waitFor();
            const queued = await page.evaluate(() => Object.values(InspectionStore.get().observations)
                .find(note => note.audioPending));
            assert.equal(queued.fieldCaptureShot, unnamed);
            assert.deepEqual(queued.cameraShots.map(shot => shot.target), [unnamed, unnamed]);

            // A queued recording alone cannot identify this section yet.
            await picker.selectOption('front');
            await prompt.filter({ hasText: 'What section is this?' }).waitFor();
            assert.ok(await page.locator('#stayInSection').isVisible());
            assert.equal(await picker.inputValue(), unnamed);

            const segments = queued.cameraShots.map((shot, i) => ({ start: shot.at / 1000, text: words[i] }));
            let release;
            const held = new Promise(resolve => { release = resolve; });
            await page.route(transcription, async route => {
                await held;
                await route.fulfill({ json: { text: words.join(' '), segments } });
            }, { times: 1 });
            const requested = page.waitForRequest(transcription);
            await page.context().setOffline(false);
            await requested;
            if (direction === 'Left') {
                // The manual name wins even though this same clip says Rear.
                await page.locator('#nameCaptureSection').click();
                await page.locator('#newSectionChoices').getByText('Elevation · Left', { exact: true }).click();
                await prompt.waitFor({ state: 'hidden' });
                assert.equal(await picker.inputValue(), 'front');
            } else if (direction === 'Right') {
                await page.locator('#nameCaptureSection').click();
                await page.locator('#customSection').click();
                await page.locator('#newSectionName').fill('Right elevation');
            }
            release();
            await page.waitForFunction(id => InspectionStore.get().observations[id]?.audioPending === false, queued.id);
            if (direction === 'Right') {
                // A transcript arriving mid-entry must not close the editor.
                assert.ok(await page.locator('#newSectionDialog').isVisible());
                assert.equal(await page.locator('#newSectionName').inputValue(), 'Right elevation');
                await page.locator('#newSectionForm button').click();
            }
            await prompt.waitFor({ state: 'hidden' });
            assert.equal(await picker.inputValue(), 'front');
            await page.reload();

            const record = await page.evaluate(() => InspectionStore.get());
            assert.equal(await picker.inputValue(), 'front');
            assert.deepEqual(record.notes.fieldCapture.sectionOrder, ['front', 'rear', 'left', 'right'].slice(0, index + 2));
            const photos = Object.values(record.photos).slice(-2);
            assert.deepEqual(photos.map(photo => photo.label), [
                'Elevation · ' + direction + ' · Overview', 'Elevation · ' + direction + ' · Window · Glazing bead damage · Close-up'
            ]);
            assert.equal(photos[0].fieldCaptureNoteId, queued.id);
            assert.deepEqual(record.observations[queued.id].cameraShots,
                queued.cameraShots.map(shot => ({ ...shot, target })));
            for (const [i, photo] of photos.entries()) {
                const note = record.observations[photo.fieldCaptureNoteId];
                assert.equal(photo.fieldCaptureShot, target);
                assert.equal(note.fieldCaptureShot, target);
                assert.equal(note.details, words[i]);
                assert.equal(note.fieldCaptureBatch, queued.cameraShots[i].batch);
                assert.equal(photo.fieldCaptureBatch, note.fieldCaptureBatch);
            }
            await picker.selectOption(target);
            assert.deepEqual(await page.locator('#savedFieldNotes p').allTextContents(), words);
        }
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
