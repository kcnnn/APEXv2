const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
    const browser = await chromium.launch({
        ...(process.env.APEX_CHROMIUM ? { executablePath: process.env.APEX_CHROMIUM } : { channel: 'chrome' }),
        args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
    });
    try {
        const url = (process.env.APEX_TEST_URL || 'http://127.0.0.1:8000') + '/inspection-capture.html';
        const errors = [];
        const start = async text => {
            const page = await browser.newPage({ viewport: { width: 390, height: 740 }, isMobile: true, hasTouch: true });
            page.on('pageerror', error => errors.push(error.message));
            await page.addInitScript(() => {
                // These inspections use typed notes. Simulate a silent microphone
                // without queuing a separate recording for each section.
                window.MediaRecorder = undefined;
                window.SpeechRecognition = class {
                    start() { this.onstart(); }
                    stop() { this.onend(); }
                };
            });
            await page.goto(url);
            await page.locator('#typeOpeningNote').tap();
            await page.locator('#openingText').fill(text);
            await page.locator('#openingFallback button').tap();
            await page.getByRole('button', { name: 'New section', exact: true }).tap();
            return page;
        };
        const checkPlaces = labels => {
            for (const place of ['Kitchen', 'Bathroom', 'Front elevation']) {
                assert.equal(labels.filter(label => label === place).length, 1, place + ' should be a single location');
            }
            assert.deepEqual(labels.filter(label =>
                /^(?:Interior|Loss detail|Interior ceilings|Collateral damage|Hail test square)$|close-up/i.test(label)), []);
        };
        const checkPhotoLocations = async page => {
            checkPlaces(await page.locator('#subjects button[data-shot]').evaluateAll(
                buttons => buttons.map(button => button.firstChild.textContent)));
        };
        const page = await start('I am inspecting reported hail damage.');
        const dialog = page.getByRole('dialog', { name: 'New section' });
        const choices = await dialog.locator('#newSectionChoices button').allTextContents();
        checkPlaces(choices);
        assert.ok(choices.includes('Roof · Front slope'));
        await checkPhotoLocations(page);
        await dialog.getByRole('button', { name: 'Kitchen', exact: true }).tap();

        const kitchen = 'This window faces the front elevation.';
        const front = 'Downspout is painted aluminum.';
        const picker = page.getByLabel('Go to section', { exact: true });
        const png = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1]);
        const save = async (note, count) => {
            await page.locator('#shutter:enabled').waitFor();
            await page.getByRole('button', { name: 'Stop voice note', exact: true }).waitFor();
            await page.getByRole('button', { name: 'Close camera', exact: true }).tap();
            await page.locator('#typeVoiceNote').tap();
            await page.locator('#voiceText').fill(note);
            await page.locator('#voiceFallback button').tap();
            const chooser = page.waitForEvent('filechooser');
            await page.getByRole('button', { name: 'Add photo', exact: true }).tap();
            await (await chooser).setFiles({
                name: 'detail.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64')
            });
            await page.locator('#progressText').getByText(count + (count === 1 ? ' photo captured' : ' photos captured')).waitFor();
        };
        const notes = page.locator('#savedFieldNotes p');
        const kitchenId = await picker.inputValue();
        await save(kitchen, 1);
        assert.deepEqual(await notes.allTextContents(), [kitchen]);
        assert.doesNotMatch(await page.locator('#fieldFollowups').textContent(), /moisture meter/i);
        await page.getByRole('button', { name: 'New section', exact: true }).tap();
        await dialog.getByRole('button', { name: 'Front elevation', exact: true }).tap();
        await save(front, 2);
        assert.deepEqual(await notes.allTextContents(), [front]);
        await page.locator('#fieldFollowups').getByText(/downspout.*tape measure/i).waitFor();
        await picker.selectOption(kitchenId);
        await page.reload();
        assert.equal(await picker.inputValue(), kitchenId);
        assert.deepEqual(await notes.allTextContents(), [kitchen]);
        assert.doesNotMatch(await page.locator('#fieldFollowups').textContent(), /downspout|moisture meter/i);

        await page.getByRole('button', { name: 'Review', exact: true }).tap();
        assert.doesNotMatch(await page.locator('#reviewFollowups').textContent(), /moisture meter/i);
        const gallery = page.locator('#reviewThumbnails');
        for (const place of ['Kitchen', 'Front elevation']) {
            const section = gallery.locator('section').filter({ has: page.getByRole('heading', { name: place, exact: true }) });
            assert.equal(await section.locator('img').count(), 1);
        }
        await gallery.getByRole('button', { name: /^Kitchen/ }).tap();
        assert.equal(await page.locator('#reviewPhotoLocation').inputValue(), kitchenId);
        checkPlaces(await page.locator('#reviewPhotoLocation option').allTextContents());
        await page.locator('#reviewPhotoDialog').getByRole('button', { name: 'Close', exact: true }).tap();
        await page.locator('#backButton').tap();
        await page.locator('#newCaptureSection').tap();
        await dialog.getByRole('button', { name: 'Roof · Front slope', exact: true }).tap();
        await save('The shingle has no visible damage.', 3);
        assert.deepEqual(await notes.allTextContents(), ['The shingle has no visible damage.']);
        assert.equal(await page.evaluate(() => Object.values(InspectionStore.get().photos).at(-1).label), 'Roof · Front slope');
        await page.reload();
        assert.equal(await picker.inputValue(), 'front-slope');
        await page.locator('#reviewButton').tap();
        await gallery.getByRole('heading', { name: 'Roof · Front slope', exact: true }).waitFor();
        await page.locator('#reviewNoteList').getByRole('heading', { name: 'Roof · Front slope', exact: true }).waitFor();
        await page.goto(new URL('inspection-review.html', url).href);
        for (const [id, label] of [[kitchenId, 'Kitchen'], ['front', 'Front elevation'], ['front-slope', 'Roof · Front slope']]) {
            const area = page.locator('[data-capture-area="' + id + '"]');
            assert.equal(await area.locator(':scope > h3').textContent(), label);
            assert.equal(await area.locator('.review-photo').count(), 1);
            assert.equal(await area.locator('.review-note').count(), 1);
        }
        await page.close();

        const water = await start('I am inspecting a water loss.');
        checkPlaces(await water.locator('#newSectionChoices button').allTextContents());
        await checkPhotoLocations(water);
        await water.setViewportSize({ width: 720, height: 350 });
        assert.equal(await water.locator('#newSectionDialog').evaluate(dialog =>
            dialog.scrollHeight <= dialog.clientHeight), true, 'Keep section actions visible in landscape');
        await water.close();

        const mixed = await start('I am inspecting hail damage at the front elevation and in the kitchen.');
        await mixed.locator('#cancelSection').tap();
        assert.equal(await mixed.locator('#sectionPicker').inputValue(), 'auto');
        await mixed.close();

        const interior = await start('I am inspecting smoke damage in the hall bathroom.');
        await interior.locator('#cancelSection').tap();
        assert.equal(await interior.locator('#sectionPicker option:checked').textContent(), 'Bathroom · Hall');
        await interior.locator('#typeVoiceNote').tap();
        await interior.locator('#voiceText').fill('Soot on the ceiling.');
        await interior.locator('#voiceFallback button').tap();
        await interior.goto(new URL('inspection-review.html', url).href);
        assert.equal(await interior.locator('[data-capture-area="room-hall-bathroom"] > h3').textContent(), 'Bathroom · Hall');
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
