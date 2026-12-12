const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
    const browser = await chromium.launch({
        ...(process.env.APEX_CHROMIUM ? { executablePath: process.env.APEX_CHROMIUM } : { channel: 'chrome' }),
        args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
    });
    try {
        const page = await browser.newPage({ viewport: { width: 390, height: 720 } });
        const transcript = 'No hail damage mechanical damage to bottom right corner of metal door Downspout is plastic and painted';
        await page.addInitScript(note => {
            window.mockTranscript = '';
            window.SpeechRecognition = class {
                start() { this.onstart(); }
                stop() {
                    this.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: window.mockTranscript }], { isFinal: true })] });
                    this.onend();
                }
            };
        });
        const requests = [];
        const elevationImageCounts = [];
        let rejectNext = true;
        let focusedChecks = 0;
        let measuredSize = 2.5;
        await page.route('https://api.openai.com/v1/responses', route => {
            const request = route.request().postDataJSON();
            if (request.text?.format?.name === 'inspection_section_check') {
                return route.fulfill({ json: { output_text: JSON.stringify({ signals: [] }) } });
            }
            const { instructions, input, text: format } = request;
            if (instructions.startsWith('Look only for an identifiable downspout')) {
                focusedChecks++;
                const lastLocation = requests.at(-1).location;
                if (lastLocation === 'Elevation · Right') assert.equal(input[0].content.length, 3);
                const visual = lastLocation === 'Elevation · Right';
                const text = JSON.stringify({
                    downspoutVisible: visual,
                    evidence: visual ? 'An elbow connects to a vertical drainpipe.' : ''
                });
                return route.fulfill({ json: { output_text: text } });
            }
            assert.equal(format.format.type, 'json_schema');
            if (rejectNext) {
                rejectNext = false;
                return route.fulfill({ status: 429, body: '{}' });
            }
            assert.match(instructions, /tape or ruler and both measurement endpoints are legible/);
            const evidence = JSON.parse(input[0].content[1].text);
            requests.push(evidence);
            elevationImageCounts.push(input[0].content.filter(block => block.type === 'input_image').length);
            const doorDetail = ['Elevation · Right', 'Elevation · Left'].includes(evidence.location);
            const text = JSON.stringify({
                issue: '', view: doorDetail ? 'Detail' : 'Close-up', subject: doorDetail ? 'Door' : 'Downspout',
                downspoutVisible: !doorDetail,
                downspoutSizeInches: evidence.capturePurpose === 'measurement' ? measuredSize : null,
                documentedDamage: evidence.capturePurpose === 'damage' ? evidence.reportedDamage : []
            });
            return route.fulfill({ json: { output: [{ content: [{ type: 'output_text', text: '```json\n' + text + '\n```' }] }] } });
        });
        const url = (process.env.APEX_TEST_URL || 'http://127.0.0.1:8000') + '/inspection-capture.html';
        await page.goto(url);
        await page.evaluate(() => {
            InspectionStore.note('fieldCapture', { loss: 'hail', locationWorkflow: 'automatic', active: 'right', taps: 0, ai: true });
            localStorage.setItem('chatgpt_api_key', 'sk-test');
        });
        await page.reload();
        const shutter = page.getByRole('button', { name: 'Take photo' });
        const measurement = page.getByRole('button', { name: 'Take a close-up of the downspout with a readable tape measure.' });
        await page.getByRole('button', { name: 'Open camera' }).click();
        await shutter.click();
        await page.locator('#photoCheckMessage').getByText('OpenAI is limiting photo checks.').waitFor({ state: 'attached' });
        assert.ok(await page.locator('#photoCheckStatus').isHidden());
        await page.locator('#closeCamera').click();
        await page.getByText('OpenAI is limiting photo checks.').waitFor();
        await page.getByRole('button', { name: 'Retry photo checks' }).click();
        await measurement.waitFor();
        assert.equal(focusedChecks, 1);
        await page.getByText('Note the downspout material (aluminum, plastic, steel, or other) and whether it is painted.', { exact: true }).waitFor();
        assert.equal(elevationImageCounts[0], 3);

        await page.evaluate(note => { window.mockTranscript = note; }, transcript);
        await page.locator('#photoLocations > summary').click();
        await page.getByRole('button', { name: 'Front elevation', exact: true }).click();
        await page.getByRole('button', { name: 'Stop voice note' }).click();
        await page.locator('#cameraFollowup').filter({ hasText: /mechanical damage/ }).waitFor();
        assert.ok(await page.locator('#savedFieldNotes').isHidden());
        await page.locator('#closeCamera').click();
        const damage = page.getByRole('button', { name: 'Take a close-up of the mechanical damage at the bottom right corner of the door.' });
        await page.locator('#savedFieldNotes').getByText(transcript, { exact: true }).waitFor();
        assert.equal(await page.getByText(/Note the downspout material/).count(), 0);
        assert.equal(await page.getByText('Note whether the downspout is painted.', { exact: true }).count(), 0);
        await damage.waitFor();
        await measurement.waitFor();
        await page.reload();
        await page.locator('#savedFieldNotes').getByText(transcript, { exact: true }).waitFor();
        await damage.click();
        await page.locator('#cameraPanel').waitFor({ state: 'visible' });
        await damage.waitFor({ state: 'hidden' });
        await shutter.click();
        await page.waitForFunction(() => Object.values(InspectionStore.get().notes)
            .some(check => check?.documentedDamage?.length && check.subjectId === 'front'));
        assert.equal(await page.evaluate(() => Object.values(InspectionStore.get().photos)
            .find(photo => photo.fieldCaptureTask === 'damage').label), 'Elevation · Front · Door · Mechanical damage at bottom right corner');
        assert.ok(await page.locator('#captureDetails').isHidden());
        assert.ok(await page.locator('#voice[data-recording]').isVisible());
        await page.locator('#cameraFollowup').filter({ hasText: /downspout/i }).click();
        await shutter.click();
        await page.waitForFunction(() => Object.values(InspectionStore.get().photos)
            .some(photo => photo.guidedLabel === 'Elevation · Front · 2.5-inch downspout · Measurement'));
        assert.ok(await page.locator('#captureDetails').isHidden());
        assert.ok(await shutter.isVisible());
        await page.locator('#closeCamera').click();
        assert.equal(await measurement.count(), 0);
        await page.getByText('Downspout measurement recorded', { exact: true }).waitFor();
        assert.ok(requests.some(request => request.location === 'Elevation · Right' && !request.inspectorNotes));
        assert.ok(requests.some(request => request.capturePurpose === 'damage' && request.inspectorNotes.includes(transcript)));
        await page.getByRole('button', { name: 'Review', exact: true }).click();
        await page.getByRole('button', { name: /Elevation · Right · Take a close-up of the downspout/ }).waitFor();
        assert.equal(await page.getByRole('button', { name: /Elevation · Front · Take a close-up of the downspout/ }).count(), 0);
        await page.getByRole('button', { name: 'Back to capture' }).click();
        await page.locator('#photoLocations > summary').click();
        await page.evaluate(() => { window.mockTranscript = 'This is the left elevation.'; });
        await page.getByRole('button', { name: 'Left elevation', exact: true }).click();
        await shutter.click();
        await page.locator('#progressText').getByText('4 photos captured').waitFor();
        await page.locator('#closeCamera').click();
        const manual = page.getByRole('button', { name: 'Downspout present · Take measurement photo', exact: true });
        await manual.click();
        await page.locator('#cameraTarget').getByText('Take a close-up of the downspout with a readable tape measure.').waitFor();
        await page.locator('#cameraPanel').waitFor({ state: 'visible' });
        await page.locator('#savedFieldNotes').getByText('Downspout present.', { exact: true }).waitFor({ state: 'attached' });
        assert.ok(await page.locator('#savedFieldNotes').isHidden());

        // A requested measurement is only a downspout photo until the scale is readable.
        measuredSize = null;
        await shutter.click();
        await page.waitForFunction(() => {
            const record = InspectionStore.get();
            const last = Object.values(record.photos).at(-1);
            return last.fieldCaptureTask === 'measurement' && last.fieldCaptureShot === 'left' &&
                !!record.notes['fieldPhotoReview:' + last.revision];
        });
        await page.locator('#cameraFollowup').filter({ hasText: /downspout/i }).waitFor();
        assert.ok(await page.locator('#captureDetails').isHidden());
        assert.equal(await page.evaluate(() => Object.values(InspectionStore.get().photos).at(-1).label),
            'Elevation · Left · Downspout');

        // A later review finds no readable scale on the initially accepted front shot.
        await page.evaluate(() => {
            const record = InspectionStore.get();
            const photo = Object.values(record.photos).find(photo => photo.fieldCaptureTask === 'measurement' &&
                photo.fieldCaptureShot === 'front');
            const key = 'fieldPhotoReview:' + photo.revision;
            InspectionStore.note(key, { ...record.notes[key], version: 0 });
        });
        await page.getByRole('button', { name: 'Review', exact: true }).click();
        await page.getByRole('button', { name: /Elevation · Front · Take a close-up of the downspout/ }).waitFor();
        assert.equal(await page.evaluate(() => Object.values(InspectionStore.get().photos)
            .some(photo => photo.guidedLabel?.includes('2.5-inch downspout'))), false);

        await page.evaluate(() => {
            const record = InspectionStore.get();
            const photo = Object.values(record.photos).find(photo => photo.fieldCaptureTask === 'measurement' &&
                photo.fieldCaptureShot === 'front');
            const key = 'fieldPhotoReview:' + photo.revision;
            InspectionStore.note(key, { ...record.notes[key], downspoutSizeInches: 3, version: 0 });
            InspectionStore.labelGuidedPhotos(record.id, [{
                id: photo.id, revision: photo.revision, label: 'Elevation · Front · 3-inch downspout · Measurement'
            }]);
        });
        rejectNext = true;
        await page.reload();
        await page.waitForFunction(() => {
            const record = InspectionStore.get();
            const photo = Object.values(record.photos).find(photo => photo.fieldCaptureTask === 'measurement' &&
                photo.fieldCaptureShot === 'front');
            const check = record.notes['fieldPhotoReview:' + photo.revision];
            return check.failed && check.downspoutSizeInches === null && photo.guidedLabel === 'Elevation · Front · Downspout';
        });
        console.log('Saved dictation, visually detected downspouts, damage prompts, and verified measurement passed.');
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
