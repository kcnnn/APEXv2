const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
    const browser = await chromium.launch({
        ...(process.env.APEX_CHROMIUM ? { executablePath: process.env.APEX_CHROMIUM } : { channel: 'chrome' }),
        args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
    });
    try {
        const page = await browser.newPage({ viewport: { width: 390, height: 720 }, isMobile: true, hasTouch: true });
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.addInitScript(() => {
            window.SpeechRecognition = class {
                start() {
                    this.onstart();
                    const results = [];
                    window.say = (text, isFinal = true) => {
                        if (results.at(-1)?.isFinal === false) results.pop();
                        results.push(Object.assign([{ transcript: text }], { isFinal }));
                        this.onresult({ results });
                    };
                }
                stop() { this.onend(); }
            };
        });
        const base = process.env.APEX_TEST_URL || 'http://127.0.0.1:8000';
        await page.goto(base + '/inspection-capture.html');
        await page.locator('#typeOpeningNote').tap();
        await page.locator('#openingText').fill('I am inspecting hail damage.');
        await page.locator('#openingFallback button').tap();
        assert.equal(await page.getByText(/Detailed workspace|Background review settings/).count(), 0);

        const shutter = page.locator('#shutter:enabled');
        const newSection = async () => {
            await page.locator('#newCaptureSection').tap();
            assert.equal(await page.locator('dialog[open]').count(), 0);
            await shutter.waitFor();
            await page.getByRole('button', { name: 'Stop voice note', exact: true }).waitFor();
        };
        const takeAndDescribe = async text => {
            // Deliver the transcript just after the shutter, in the same event
            // turn, so scheduling delays never shift words to the next frame.
            await shutter.evaluate((button, phrase) =>
                button.addEventListener('click', () => window.say(phrase), { once: true }), text);
            await shutter.tap();
            assert.ok((await page.locator('#voiceText').inputValue()).includes(text));
        };
        const overview = "Hey, I'm at the front elevation. This is the overview.";
        const door = 'The front door has mechanical damage on the bottom right corner.';
        const hallway = 'This is the hallway overview.';
        await newSection();
        await takeAndDescribe(overview);
        await page.locator('#cameraTarget').getByText('Elevation · Front', { exact: true }).waitFor();
        await takeAndDescribe(door);
        // Move directly into a different section with the camera still open.
        await newSection();
        assert.equal(await page.locator('#voiceText').inputValue(), '');
        await takeAndDescribe(hallway);
        await page.locator('#cameraTarget').getByText('Hallway', { exact: true }).waitFor();
        await page.locator('#closeCamera').tap();
        await page.waitForFunction(() => Object.values(InspectionStore.get().photos)
            .filter(photo => photo.storageStatus === 'saved' && photo.fieldCaptureNoteId).length === 3);

        await page.reload();
        const { photos, observations } = await page.evaluate(() => InspectionStore.get());
        const [first, second, third] = Object.values(photos);
        assert.equal(first.fieldCaptureShot, second.fieldCaptureShot);
        assert.notEqual(first.fieldCaptureShot, third.fieldCaptureShot);
        for (const [photo, text] of [[first, overview], [second, door], [third, hallway]]) {
            const note = observations[photo.fieldCaptureNoteId];
            assert.equal(note.details, text);
            assert.equal(note.fieldCaptureShot, photo.fieldCaptureShot);
        }
        const picker = page.locator('#sectionPicker');
        assert.equal(await picker.inputValue(), third.fieldCaptureShot);
        await picker.selectOption(first.fieldCaptureShot);
        assert.deepEqual(await page.locator('#savedFieldNotes p').allTextContents(), [overview, door]);
        await page.locator('#reviewButton').tap();
        const gallery = page.locator('#reviewThumbnails');
        assert.deepEqual(await gallery.locator('h3').allTextContents(), ['Elevation · Front', 'Hallway']);
        assert.deepEqual(await gallery.locator('.review-thumbnail span').allTextContents(), [
            'Elevation · Front · Overview',
            'Elevation · Front · Door · Mechanical damage at bottom right corner',
            'Hallway · Overview'
        ]);

        // A room named in a later voice note must also own the earlier
        // overview and the silent frame taken while the mic was paused.
        await page.locator('#backButton').tap();
        await newSection();
        const unnamed = 'This is the overview.';
        const bedroom = "I'm in the bedroom.";
        await takeAndDescribe(unnamed);
        await page.getByRole('button', { name: 'Stop voice note', exact: true }).tap();
        const resume = page.getByRole('button', { name: 'Start voice note', exact: true });
        await resume.waitFor();
        await shutter.tap();
        await resume.tap();
        await page.getByRole('button', { name: 'Stop voice note', exact: true }).waitFor();
        await page.evaluate(phrase => window.say(phrase), bedroom);
        await page.locator('#cameraTarget').getByText('Bedroom', { exact: true }).waitFor();
        const firstBedroom = await picker.inputValue();

        // Repeating the same room type after New section is a different room.
        for (const [location, phrase] of [
            ['Bedroom · 2', 'This is the bedroom overview.'],
            ['Roof · Front slope', "I'm on the front roof slope. Overview."],
            ['Roof · Ridge', 'This is the roof ridge. Close-up.']
        ]) {
            await newSection();
            await takeAndDescribe(phrase);
            await page.locator('#cameraTarget').getByText(location, { exact: true }).waitFor();
        }
        await page.locator('#closeCamera').tap();
        await page.locator('#reviewButton').tap();
        assert.deepEqual((await gallery.locator('h3').allTextContents()).slice(2), [
            'Bedroom', 'Bedroom · 2', 'Roof · Front slope', 'Roof · Ridge'
        ]);
        assert.deepEqual((await gallery.locator('.review-thumbnail span').allTextContents()).slice(3), [
            'Bedroom · Overview', 'Bedroom', 'Bedroom · 2 · Overview',
            'Roof · Front slope · Overview', 'Roof · Ridge · Close-up'
        ]);
        await page.locator('#backButton').tap();
        await picker.selectOption(firstBedroom);
        assert.deepEqual(await page.locator('#savedFieldNotes p').allTextContents(), [unnamed, bedroom]);

        // An interim speech hypothesis must remain editable by the recognizer.
        await newSection();
        await page.evaluate(() => window.say('This is bedroom', false));
        await page.waitForTimeout(350);
        assert.ok(await page.locator('#nameCaptureSection').isVisible());
        await takeAndDescribe('This is bedroom three. This is the overview.');
        await page.locator('#cameraTarget').getByText('Bedroom · 3', { exact: true }).waitFor();

        // A section can also be named from Review, without leaving the room
        // currently in use or losing a photo that preceded the name.
        await newSection();
        await takeAndDescribe('Window close-up of glazing bead damage.');
        await shutter.tap();
        await newSection();
        await takeAndDescribe('Rear elevation, front door.');
        await page.locator('#cameraTarget').getByText('Elevation · Rear', { exact: true }).waitFor();
        await page.locator('#reviewButton').tap();
        await page.locator('#reviewLocationPrompt').filter({ hasText: /Name Section/ }).tap();
        await page.locator('#newSectionChoices').getByText('Elevation · Left', { exact: true }).tap();
        await page.locator('#reviewLocationPrompt').waitFor({ state: 'hidden' });
        assert.deepEqual((await gallery.locator('.review-thumbnail span').allTextContents()).slice(-4), [
            'Bedroom · 3 · Overview', 'Elevation · Left · Window · Glazing bead damage · Close-up',
            'Elevation · Left', 'Elevation · Rear · Door'
        ]);
        await page.locator('#backButton').tap();
        assert.equal(await picker.inputValue(), 'rear');
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
