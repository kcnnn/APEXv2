const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
    const browser = await chromium.launch({
        ...(process.env.APEX_CHROMIUM ? { executablePath: process.env.APEX_CHROMIUM } : { channel: 'chrome' }),
        args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
    });
    try {
        const page = await browser.newPage({ viewport: { width: 390, height: 740 }, isMobile: true, hasTouch: true });
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const url = (process.env.APEX_TEST_URL || 'http://127.0.0.1:8000') + '/inspection-capture.html';
        await page.goto(url);
        const originals = await page.evaluate(async () => {
            InspectionStore.note('fieldCapture', {
                loss: 'water', locationWorkflow: 'automatic',
                active: 'water-kitchen', activeSection: 'water-kitchen', waterRoom: 'water-kitchen'
            });
            // Photo numbers are local to the room. Give every frame a distinct original.
            const canvas = document.createElement('canvas');
            const context = canvas.getContext('2d');
            const noteId = InspectionStore.saveObservation({
                details: 'Here is the bathroom vanity.', fieldCaptureShot: 'water-bathroom'
            });
            for (let n = 0; n <= 7; n++) {
                context.fillStyle = 'hsl(' + n * 40 + ' 60% 50%)';
                context.fillRect(0, 0, canvas.width, canvas.height);
                const saved = await InspectionStore.recordPhoto('Miscellaneous', n ? 'Bathroom' : 'Kitchen', canvas.toDataURL(), {
                    id: 'frame-' + n, fieldCaptureShot: n ? 'water-bathroom' : 'water-kitchen',
                    ...(n === 7 ? { fieldCaptureNoteId: noteId, guidedLabel: 'Bathroom · Vanity', guidedLabelEdited: true } : {}),
                    qualityWarning: n === 1 ? 'Very dark. Try more light.' : ''
                });
                if (!saved) throw new Error('Failed to seed frame ' + n);
            }
            const photos = InspectionStore.get().photos;
            InspectionStore.note('fieldPhotoReview:' + photos['frame-7'].revision, {
                subjectId: 'water-bathroom', issue: 'Photo appears blurry'
            });
            return photos;
        });
        await page.waitForFunction(() => navigator.serviceWorker.controller);
        await page.context().setOffline(true);
        await page.goto(url + '?review=1');
        const seventh = page.locator('#exceptions li').filter({ hasText: 'Photo 7' });
        const openRetake = async () => {
            assert.equal(await seventh.locator('img').getAttribute('src'), originals['frame-7'].thumbnail);
            await seventh.getByRole('button').tap();
            await page.locator('#reviewPhotoDialog[open]').waitFor();
            await page.waitForFunction(async () =>
                document.querySelector('#reviewPhotoImage').src === await InspectionStore.getPhoto('frame-7'));
            assert.match(await page.locator('#reviewPhotoIssue').innerText(), /Photo appears blurry/);
            assert.equal(await page.locator('#reviewPhotoNumber').innerText(), 'Photo 7');
            assert.equal(await page.locator('#reviewPhotoTitle').innerText(), 'Bathroom · Vanity');
            await page.locator('#retakePhoto').tap();
            await page.locator('#cameraPanel').waitFor();
            assert.equal(await page.locator('#retakeReference').getAttribute('src'), originals['frame-7'].thumbnail);
            assert.equal(await page.locator('#cameraTarget').innerText(), 'Retake photo 7 · Bathroom · Vanity');
        };
        const checkReview = async () => {
            await page.locator('#review').waitFor();
            await page.locator('#exceptions').getByText(/Very dark/).waitFor();
            const record = await page.evaluate(() => InspectionStore.get());
            assert.equal(record.notes.fieldCapture.active, 'water-kitchen');
            assert.equal(record.notes.fieldCapture.activeSection, 'water-kitchen');
            for (const [id, photo] of Object.entries(originals)) assert.deepEqual(record.photos[id], photo);
            return Object.values(record.photos);
        };
        await openRetake();
        await page.setViewportSize({ width: 720, height: 350 });
        const close = await page.locator('#closeCamera').boundingBox();
        const title = await page.locator('#cameraTarget').boundingBox();
        assert.ok(close.x + close.width <= title.x, 'the close button does not obscure the original label');
        await page.locator('#closeCamera').tap();
        assert.equal((await checkReview()).length, 8);
        await page.setViewportSize({ width: 390, height: 740 });
        await openRetake();
        // A failed write must leave the warning and its retake target intact.
        await page.evaluate(() => {
            const recordPhoto = InspectionStore.recordPhoto;
            InspectionStore.recordPhoto = () => {
                InspectionStore.recordPhoto = recordPhoto;
                return Promise.resolve(false);
            };
        });
        await page.locator('#shutter').tap();
        await page.locator('#captureStatus').getByText(/Photo not saved/).waitFor();
        assert.equal(await page.evaluate(() => Object.keys(InspectionStore.get().photos).length), 8);
        await page.locator('#shutter').tap();
        const photos = await checkReview();
        assert.equal(photos.length, 9);
        assert.equal(photos.at(-1).fieldCaptureRetakeOf, 'frame-7');
        assert.equal(photos.at(-1).fieldCaptureShot, 'water-bathroom');
        assert.equal(photos.at(-1).fieldCaptureNoteId, originals['frame-7'].fieldCaptureNoteId);
        assert.equal(photos.at(-1).guidedLabel, 'Bathroom · Vanity');
        assert.notEqual(photos.at(-1).revision, originals['frame-7'].revision);
        assert.equal(photos.at(-1).storageStatus, 'saved');
        await page.locator('#reviewThumbnails').getByText('Photo 7 · Retaken').waitFor();
        assert.equal(await seventh.count(), 0);
        await page.reload();
        assert.deepEqual(await checkReview(), photos);
        assert.equal(await seventh.count(), 0);
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
