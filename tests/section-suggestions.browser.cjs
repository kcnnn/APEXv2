const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
    const browser = await chromium.launch({
        ...(process.env.APEX_CHROMIUM ? { executablePath: process.env.APEX_CHROMIUM } : { channel: 'chrome' }),
        args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
    });
    try {
        for (const [loss, roomId] of [['water', 'water-bathroom'], ['smoke', 'room-bathroom']]) {
            const page = await browser.newPage({ viewport: { width: 390, height: 720 }, isMobile: true, hasTouch: true });
            const errors = [];
            page.on('pageerror', error => errors.push(error.message));
            await page.addInitScript(() => {
                localStorage.setItem('chatgpt_api_key', 'sk-test');
                window.SpeechRecognition = class {
                    start() {
                        this.onstart();
                        window.say = text => this.onresult({ results: [Object.assign([{ transcript: text }], { isFinal: true })] });
                    }
                    stop() { this.onend(); }
                };
            });
            let visibleRoom = 'water-bathroom';
            let issue = '';
            const locationChecks = [];
            await page.route('https://api.openai.com/**', route => {
                if (!route.request().url().endsWith('/responses')) return route.fulfill({ json: { text: '' } });
                const request = route.request().postDataJSON();
                const reply = result => route.fulfill({ json: { output_text: JSON.stringify(result) } });
                const format = request.text?.format;
                if (format?.name === 'inspection_section_check') return reply({ signals: [] });
                if (format?.name !== 'inspection_photo_check') return route.fulfill({ status: 503 });
                const locate = format.schema.properties.visibleRoom;
                if (locate) {
                    assert.ok(locate.enum.includes(visibleRoom));
                    assert.ok(request.input[0].content.some(part => part.type === 'input_image'));
                    locationChecks.push(visibleRoom);
                }
                return reply({
                    issue, view: 'Detail', subject: !visibleRoom ? 'Sink' : visibleRoom === 'water-kitchen' ? 'Cabinet' : 'Toilet',
                    waterEvidence: ['wall-present'], waterFraming: 'detail', waterArea: '',
                    documentedDamage: [], downspoutVisible: false, downspoutSizeInches: null,
                    ...(locate ? { visibleRoom } : {})
                });
            });
            const base = process.env.APEX_TEST_URL || 'http://127.0.0.1:8000';
            await page.goto(base + '/inspection-capture.html');
            await page.locator('#typeOpeningNote').tap();
            await page.locator('#openingText').fill('I am inspecting a ' + loss + ' loss.');
            await page.locator('#openingFallback button').tap();
            const picker = page.locator('#sectionPicker');
            const confirm = page.locator('#confirmSection');
            const shutter = page.locator('#shutter:enabled');
            const listening = page.getByRole('button', { name: 'Stop voice note', exact: true });
            const startSection = async () => {
                await page.locator('#newCaptureSection').tap();
                await shutter.waitFor();
                await listening.waitFor();
                return picker.inputValue();
            };
            let count = 0;
            const takePhoto = async () => {
                await shutter.tap();
                await page.waitForFunction(n => {
                    const record = InspectionStore.get();
                    const photo = Object.values(record.photos)[n - 1];
                    const check = photo && record.notes['fieldPhotoReview:' + photo.revision];
                    return check && !check.failed && check.subjectId === photo.fieldCaptureShot;
                }, ++count);
            };

            // With no spoken words, distinctive visual evidence invites one
            // confirmation while the camera and mic remain available.
            const unnamed = await startSection();
            await takePhoto();
            await confirm.filter({ hasText: /Bathroom/i }).waitFor();
            assert.equal(await picker.inputValue(), unnamed);
            assert.ok(await listening.isVisible() && await shutter.isVisible());
            await takePhoto();
            assert.deepEqual(locationChecks, ['water-bathroom', 'water-bathroom']);
            assert.equal(await picker.inputValue(), unnamed);
            await confirm.tap();
            await page.locator('#cameraTarget').getByText('Bathroom', { exact: true }).waitFor();
            assert.equal(await picker.inputValue(), roomId);
            assert.ok(await page.locator('#sectionPrompt').isHidden());
            await page.waitForFunction(id => Object.values(InspectionStore.get().photos).every(photo =>
                photo.fieldCaptureShot === id && (photo.guidedLabel || photo.label) === 'Bathroom · Toilet'), roomId);
            await page.locator('#cameraFollowup').filter({ hasText: /texture/i }).waitFor();
            assert.ok(await page.locator('.capture-details').isHidden());
            assert.ok(await listening.isVisible() && await shutter.isVisible());

            if (loss === 'water') {
                // The inspector can supply a more specific name without
                // accepting the generic suggestion or opening a form.
                await startSection();
                await takePhoto();
                await confirm.filter({ hasText: /Bathroom/i }).waitFor();
                await page.evaluate(() => window.say('I am in the hall bathroom.'));
                await page.locator('#cameraTarget').getByText('Bathroom · Hall', { exact: true }).waitFor();
                await takePhoto();
                assert.equal(await picker.inputValue(), 'water-hall-bathroom');
                assert.ok(await page.locator('#sectionPrompt').isHidden());
                assert.ok(await confirm.isHidden());

                const mixed = await startSection();
                await takePhoto();
                await confirm.filter({ hasText: /Bathroom/i }).waitFor();
                visibleRoom = 'water-kitchen';
                await takePhoto();
                await confirm.waitFor({ state: 'hidden' });
                assert.equal(await picker.inputValue(), mixed);
                assert.ok(await page.locator('#nameCaptureSection').isVisible());
                assert.deepEqual(await page.evaluate(() => Object.values(InspectionStore.get().photos)
                    .slice(-2).map(photo => photo.fieldCaptureShot)), [mixed, mixed]);
            } else {
                // A sink alone and a blurry image must not decide the room.
                const pending = await startSection();
                visibleRoom = '';
                await takePhoto();
                assert.ok(await confirm.isHidden());
                visibleRoom = 'water-bathroom';
                issue = 'Photo appears blurry';
                await takePhoto();
                assert.ok(await confirm.isHidden());
                issue = '';
                await takePhoto();
                await confirm.filter({ hasText: 'Bathroom · 2' }).waitFor();
                await page.locator('#newCaptureSection').tap();
                await page.locator('#stayInSection').waitFor();
                assert.equal(await picker.inputValue(), pending);
                await confirm.tap();
                await page.locator('#stayInSection').waitFor({ state: 'hidden' });
                await shutter.waitFor();
                await listening.waitFor();
                assert.notEqual(await picker.inputValue(), pending);
                const record = await page.evaluate(() => InspectionStore.get());
                assert.deepEqual(Object.values(record.photos).slice(-3).map(photo => photo.fieldCaptureShot),
                    [pending, pending, pending]);
                assert.equal(record.notes.fieldCapture.namedSections.find(item => item.id === pending).label, 'Bathroom · 2');
            }
            assert.deepEqual(errors, []);
            await page.close();
        }
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
