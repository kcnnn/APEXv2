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
            window.speechStarts = 0;
            window.SpeechRecognition = class {
                start() {
                    window.speechStarts++;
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
        const listening = page.getByRole('button', { name: 'Stop voice note', exact: true });
        const prompt = page.locator('#sectionPrompt');
        const question = page.locator('#sectionQuestion');
        const stay = page.locator('#stayInSection');
        const newSection = async () => {
            await page.locator('#newCaptureSection').tap();
            assert.equal(await page.locator('dialog[open]').count(), 0);
            await shutter.waitFor();
            await listening.waitFor();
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
        // Waiting for a name should prompt without implying a switch is pending.
        assert.ok(await prompt.isVisible() && await question.isHidden() && await stay.isHidden());
        await question.waitFor({ timeout: 15000 });
        assert.match(await question.textContent(), /What section is this\?/i);
        assert.ok(await stay.isHidden() && await shutter.isVisible() && await listening.isVisible());
        await takeAndDescribe(overview);
        await page.locator('#cameraTarget').getByText('Elevation · Front', { exact: true }).waitFor();
        assert.ok(await prompt.isHidden());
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
        const liveCapture = () => page.evaluate(() => ({
            section: InspectionStore.get().notes.fieldCapture.activeSection,
            video: document.querySelector('#preview').srcObject?.getVideoTracks()[0].id,
            speechStarts: window.speechStarts
        }));
        const requestSwitch = async action => {
            const before = await liveCapture();
            await action();
            await question.waitFor({ timeout: 3000 });
            assert.match(await question.textContent(), /What section is this\?/i);
            assert.ok(await stay.isVisible());
            assert.equal(await page.locator('dialog[open]').count(), 0);
            assert.equal(await picker.inputValue(), before.section);
            assert.deepEqual(await liveCapture(), before);
            assert.equal(await shutter.isVisible(), !!before.video);
            assert.equal(await listening.isVisible(), !!before.video);
        };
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
        await listening.tap();
        const resume = page.getByRole('button', { name: 'Start voice note', exact: true });
        await resume.waitFor();
        await shutter.tap();
        await resume.tap();
        await listening.waitFor();
        // Canceling the switch must also cancel the deferred navigation when
        // the inspector eventually names the room.
        await requestSwitch(() => page.locator('#newCaptureSection').tap());
        await stay.tap();
        assert.ok(await stay.isHidden());
        await page.evaluate(phrase => window.say(phrase), bedroom);
        await page.locator('#cameraTarget').getByText('Bedroom', { exact: true }).waitFor();
        assert.ok(await prompt.isHidden() && await listening.isVisible());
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

        // Review remains accessible before the room has been named.
        await newSection();
        await takeAndDescribe('Window close-up of glazing bead damage.');
        await shutter.tap();
        await page.locator('#reviewButton').tap();
        await page.locator('#reviewLocationPrompt').filter({ hasText: /Name Section/ }).tap();
        await page.locator('#newSectionChoices').getByText('Elevation · Left', { exact: true }).tap();
        await page.locator('#reviewLocationPrompt').waitFor({ state: 'hidden' });
        await page.locator('#backButton').tap();
        assert.equal(await picker.inputValue(), 'left');
        await newSection();
        await takeAndDescribe('Rear elevation, front door.');
        await page.locator('#cameraTarget').getByText('Elevation · Rear', { exact: true }).waitFor();
        await page.locator('#reviewButton').tap();
        assert.deepEqual((await gallery.locator('.review-thumbnail span').allTextContents()).slice(-4), [
            'Bedroom · 3 · Overview', 'Elevation · Left · Window · Glazing bead damage · Close-up',
            'Elevation · Left', 'Elevation · Rear · Door'
        ]);
        await page.locator('#backButton').tap();
        assert.equal(await picker.inputValue(), 'rear');

        // A spoken answer completes the requested New section automatically.
        await newSection();
        await takeAndDescribe('Here is the window close-up.');
        await page.evaluate(() => window.say('The bedroom and bathroom share this wall.'));
        await page.waitForTimeout(350);
        assert.ok(await prompt.isVisible());
        const pending = await picker.inputValue();
        await requestSwitch(() => page.locator('#newCaptureSection').tap());
        await page.evaluate(() => window.say("I'm at the right elevation."));
        await stay.waitFor({ state: 'hidden' });
        await page.locator('#nameCaptureSection').waitFor();
        await shutter.waitFor();
        await listening.waitFor();
        assert.notEqual(await picker.inputValue(), pending);
        assert.ok(await question.isHidden());
        assert.equal(await page.locator('#voiceText').inputValue(), '');

        // The picker must defer its switch too. This time name the section
        // manually and verify that both previous photos stayed behind.
        await takeAndDescribe(unnamed);
        assert.ok(await picker.isHidden());
        await page.locator('#closeCamera').tap();
        await resume.waitFor();
        await requestSwitch(() => picker.selectOption('rear'));
        await page.locator('#nameCaptureSection').tap();
        await page.locator('#newSectionChoices').getByText('Office', { exact: true }).tap();
        await page.locator('#cameraTarget').getByText('Elevation · Rear', { exact: true }).waitFor();
        assert.ok(await prompt.isHidden());
        assert.equal(await picker.inputValue(), 'rear');
        assert.deepEqual(await page.locator('#savedFieldNotes p').allTextContents(), ['Rear elevation, front door.']);
        await page.locator('#reviewButton').tap();
        assert.deepEqual((await gallery.locator('.review-thumbnail span').allTextContents()).slice(-2), [
            'Elevation · Right · Window · Close-up', 'Office · Overview'
        ]);

        // A typed answer is still part of this section after the field closes.
        await page.locator('#backButton').tap();
        await newSection();
        await page.locator('#closeCamera').tap();
        await page.locator('#typeVoiceNote').tap();
        const typed = 'This is the utility room. Chipped trim.';
        await page.locator('#voiceText').fill(typed);
        await page.locator('#typeVoiceNote').tap();
        await page.locator('#cameraTarget').getByText('Utility room', { exact: true }).waitFor();
        await picker.selectOption('rear');
        await picker.selectOption({ label: 'Utility room' });
        assert.deepEqual(await page.locator('#savedFieldNotes p').allTextContents(), [typed]);
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
