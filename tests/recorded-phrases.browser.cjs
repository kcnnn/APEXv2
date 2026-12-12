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
        // Let the first set of image checks finish with no identified subject.
        // The audio transcript arrives later and must correct all four labels.
        await page.route('https://api.openai.com/v1/responses', route => {
            const name = route.request().postDataJSON().text.format.name;
            const result = name === 'inspection_section_check' ? { signals: [] }
                : name === 'water_overview_check' ? { roomContext: false, subject: '' }
                : { issue: '', view: '', subject: '', waterArea: '', waterFraming: '', waterEvidence: [] };
            return route.fulfill({ json: { output_text: JSON.stringify(result) } });
        });
        const base = process.env.APEX_TEST_URL || 'http://127.0.0.1:8000';
        await page.goto(base + '/inspection-capture.html');
        await page.locator('#typeOpeningNote').click();
        await page.locator('#openingText').fill('Water loss in the bathroom.');
        await page.locator('#openingFallback button').click();
        await page.evaluate(() => localStorage.setItem('chatgpt_api_key', 'sk-test'));
        await page.context().setOffline(true);
        await page.locator('#openCamera').click();
        await page.getByText('Recording on this device…', { exact: true }).waitFor();
        const phrases = ['This is the bathroom overview.', "Here's the vanity.", "Here's underneath the vanity.", "Here's the drawer."];
        for (let i = 0; i < phrases.length; i++) {
            await page.locator('#shutter').click();
            await page.locator('#progressText').getByText(i ? (i + 1) + ' photos captured' : '1 photo captured').waitFor();
        }
        await page.locator('#closeCamera').click();
        await page.getByText('Voice recording saved on this device.').waitFor();
        const queued = await page.evaluate(() => Object.values(InspectionStore.get().observations).find(note => note.audioPending));
        const shots = queued.cameraShots;
        assert.equal(shots.length, phrases.length);
        // One Whisper segment covers the entire walk. The word offsets are
        // relative to the original clip, independent of network and save times.
        const text = phrases.join(' ');
        const words = phrases.flatMap((phrase, i) => {
            const tokens = phrase.replace(/\.$/, '').split(' ');
            const at = shots[i].at / 1000;
            const step = Math.min(.15, ((shots[i + 1]?.at ?? shots[i].at + 500) / 1000 - at) / (tokens.length * 3));
            return tokens.map((word, j) => ({ word, start: at + step * j, end: at + step * (j + 1) }));
        });
        const segments = [{ start: 0, end: words.at(-1).end, text }];
        const transcription = 'https://api.openai.com/v1/audio/transcriptions';
        let release;
        const held = new Promise(resolve => { release = resolve; });
        await page.route(transcription, async route => {
            await held;
            await route.fulfill({ json: { text, segments, words } });
        });
        const requested = page.waitForRequest(transcription);
        await page.context().setOffline(false);
        const request = await requested;
        await page.waitForFunction(() => {
            const record = InspectionStore.get();
            return Object.values(record.photos).every(photo => record.notes['fieldPhotoReview:' + photo.revision]);
        });
        release();
        await page.waitForFunction(id => InspectionStore.get().observations[id]?.audioPending === false, queued.id);
        const saved = await page.evaluate(() => InspectionStore.get());
        const notes = Object.values(saved.observations).filter(note => note.fieldCaptureShot === 'water-bathroom');
        assert.equal(notes.map(note => note.details).join(' '), text, 'retain every phrase exactly once');
        assert.deepEqual(Object.values(saved.photos).map(photo => saved.observations[photo.fieldCaptureNoteId]?.details), phrases);
        assert.ok(request.postDataBuffer().includes(Buffer.from('name="timestamp_granularities[]"\r\n\r\nword\r\n')));
        await page.waitForFunction(() => {
            const record = InspectionStore.get();
            return Object.values(record.photos).every(photo =>
                record.notes['fieldPhotoReview:' + photo.revision]?.context?.includes(record.observations[photo.fieldCaptureNoteId].details));
        });
        await page.reload();
        const labels = await page.evaluate(() => Object.values(InspectionStore.get().photos).map(photo => photo.guidedLabel || photo.label));
        assert.deepEqual(labels, [
            'Bathroom · Overview', 'Bathroom · Vanity', 'Bathroom · Vanity · Under sink', 'Bathroom · Vanity · Drawer construction'
        ]);
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
