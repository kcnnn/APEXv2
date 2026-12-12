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
                    window.narrate = (transcript, isFinal = true) => this.onresult({
                        results: [Object.assign([{ transcript }], { isFinal })]
                    });
                }
                stop() { setTimeout(() => this.onend(), 75); }
            };
        });
        const url = (process.env.APEX_TEST_URL || 'http://127.0.0.1:8000') + '/inspection-capture.html';
        await page.goto(url);
        await page.getByRole('button', { name: 'Start dictation', exact: true }).click();
        await page.evaluate(() => window.narrate('Water loss in the hall', false));
        const openingNote = page.getByRole('textbox', { name: 'Opening note' });
        assert.equal(await openingNote.inputValue(), 'Water loss in the hall');
        assert.equal(await openingNote.evaluate(node => node.readOnly), true);
        await page.evaluate(() => window.narrate('Water loss in the hall bathroom.'));
        await page.getByRole('button', { name: 'Stop dictation', exact: true }).click();
        const picker = page.getByLabel('Go to section', { exact: true });
        const open = page.getByRole('button', { name: 'Open camera' });
        const shutter = page.getByRole('button', { name: 'Take photo', exact: true });
        const takePhoto = async count => {
            await shutter.click();
            await page.locator('#progressText').getByText(count + (count === 1 ? ' photo captured' : ' photos captured'), { exact: true }).waitFor();
        };
        const narrate = async text => {
            await page.getByText('Listening…', { exact: true }).waitFor();
            await page.evaluate(text => window.narrate(text), text);
        };

        await open.waitFor();
        assert.equal(await picker.inputValue(), 'water-hall-bathroom');
        await open.click();
        await narrate('This is the overview.');
        await takePhoto(1);
        await page.getByRole('button', { name: 'Stop voice note' }).click();
        await page.getByText('Voice note saved.', { exact: true }).waitFor();
        await page.getByRole('button', { name: 'Start voice note' }).click();
        await page.evaluate(() => window.narrate('Here is the', false));
        const liveNote = page.locator('#captureDock').getByRole('textbox', { name: 'Field note' });
        assert.match(await liveNote.inputValue(), /This is the overview.*\nHere is the$/);
        const liveBounds = await liveNote.boundingBox();
        assert.ok(liveBounds && liveBounds.y >= 0 && liveBounds.y + liveBounds.height <= 720);
        await narrate('Here is the sink.');
        await takePhoto(2);
        await page.getByRole('button', { name: 'Close camera' }).click();
        await open.click();
        await narrate('This is the doorway.');
        await takePhoto(3);

        const newSection = page.getByRole('button', { name: 'New section', exact: true });
        const sectionDialog = page.getByRole('dialog', { name: 'New section' });
        const customName = sectionDialog.getByRole('textbox', { name: 'Section name' });
        await newSection.click();
        await sectionDialog.waitFor();
        assert.equal(await customName.isVisible(), false);
        assert.equal(await page.evaluate(() => document.activeElement.matches('input, textarea, [contenteditable]')), false);
        await sectionDialog.getByRole('button', { name: 'Kitchen', exact: true }).click();
        await sectionDialog.waitFor({ state: 'hidden' });
        assert.equal(await picker.inputValue(), 'water-kitchen');

        await newSection.click();
        await sectionDialog.getByRole('button', { name: 'Custom name', exact: true }).click();
        assert.equal(await customName.evaluate(input => document.activeElement === input && !input.hasAttribute('list')), true);
        await customName.fill('Utility closet');
        await sectionDialog.getByRole('button', { name: 'Start section' }).click();
        await sectionDialog.waitFor({ state: 'hidden' });
        await page.locator('#cameraTarget').getByText('Utility closet', { exact: true }).waitFor();
        const closetId = await picker.inputValue();
        await open.click();
        await narrate('This closet is beside the bathroom.');
        await takePhoto(4);
        await picker.selectOption('water-hall-bathroom');
        await page.locator('#cameraTarget').getByText('Bathroom · Hall', { exact: true }).waitFor();
        const section = page.getByRole('region', { name: 'Bathroom · Hall notes and photo follow-ups' });
        await section.getByText('Here is the sink.', { exact: true }).waitFor();
        await section.getByRole('button', { name: /moisture meter/ }).waitFor();
        assert.equal(await section.getByText('This closet is beside the bathroom.', { exact: true }).count(), 0);
        assert.equal(await section.evaluate(node => node.previousElementSibling.id === 'photoLocations' &&
            node.nextElementSibling.id === 'captureSections'), true);
        await open.click();
        await narrate('This is the vanity.');
        await takePhoto(5);
        await page.getByRole('button', { name: 'Close camera' }).click();
        await page.getByText('Voice note saved.', { exact: true }).waitFor();
        await page.reload();
        assert.equal(await picker.inputValue(), 'water-hall-bathroom');

        const { photos, notes } = await page.evaluate(() => {
            const record = InspectionStore.get();
            return {
                photos: Object.values(record.photos).map(photo => photo.fieldCaptureShot),
                notes: Object.values(record.observations).filter(note => note.fieldCaptureShot)
                    .map(note => [note.fieldCaptureShot, note.details])
            };
        });
        assert.deepEqual(photos, ['water-hall-bathroom', 'water-hall-bathroom', 'water-hall-bathroom', closetId, 'water-hall-bathroom']);
        assert.deepEqual(notes, [
            ['water-hall-bathroom', 'This is the overview.'],
            ['water-hall-bathroom', 'Here is the sink.'],
            ['water-hall-bathroom', 'This is the doorway.'],
            [closetId, 'This closet is beside the bathroom.'],
            ['water-hall-bathroom', 'This is the vanity.']
        ]);
        await page.getByRole('button', { name: 'Review', exact: true }).click();
        const gallery = page.locator('#reviewThumbnails');
        assert.equal(await gallery.locator('section').filter({ has: page.getByRole('heading', { name: 'Bathroom · Hall', exact: true }) }).locator('img').count(), 4);
        assert.equal(await gallery.locator('section').filter({ has: page.getByRole('heading', { name: 'Utility closet', exact: true }) }).locator('img').count(), 1);

        await page.getByRole('button', { name: 'Back to capture' }).click();
        await picker.selectOption('auto');
        await open.click();
        await narrate('Here is the overview of my daughter’s bedroom.');
        await takePhoto(6);
        await page.getByRole('button', { name: 'Stop voice note' }).click();
        await page.locator('#cameraTarget').getByText('Bedroom · Daughter', { exact: true }).waitFor();
        const daughterRoom = await picker.inputValue();
        assert.ok(daughterRoom.startsWith('section-'));
        await page.getByRole('button', { name: 'Start voice note' }).click();
        await narrate('This is the carpeting.');
        await takePhoto(7);
        await page.getByRole('button', { name: 'Close camera' }).click();
        await page.getByText('Voice note saved.', { exact: true }).waitFor();
        await newSection.click();
        await sectionDialog.getByRole('button', { name: 'Custom name', exact: true }).click();
        await customName.fill('Daughter bedroom');
        await sectionDialog.getByRole('button', { name: 'Start section' }).click();
        assert.equal(await picker.inputValue(), daughterRoom);
        assert.equal(await picker.getByRole('option', { name: 'Bedroom · Daughter', exact: true }).count(), 1);
        await page.getByRole('button', { name: 'Review', exact: true }).click();
        await gallery.getByRole('button', { name: 'Bedroom · Daughter · Overview', exact: true }).waitFor();
        await gallery.getByRole('button', { name: 'Bedroom · Daughter · Floor carpeting', exact: true }).waitFor();
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
