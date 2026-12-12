const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
    const browser = await chromium.launch(process.env.APEX_CHROMIUM
        ? { executablePath: process.env.APEX_CHROMIUM } : { channel: 'chrome' });
    try {
        const page = await browser.newPage({ viewport: { width: 390, height: 740 }, isMobile: true, hasTouch: true });
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const url = (process.env.APEX_TEST_URL || 'http://127.0.0.1:8000') + '/inspection-capture.html';
        await page.goto(url);
        const initial = await page.evaluate(async () => {
            InspectionStore.note('fieldCapture', {
                loss: 'water', locationWorkflow: 'automatic',
                active: 'water-bathroom', activeSection: 'water-bathroom', waterRoom: 'water-bathroom'
            });
            const note = InspectionStore.saveObservation({
                details: 'Bathroom vanity and sink.', fieldCaptureShot: 'water-bathroom'
            });
            // Both rooms have a blurry Photo 1. The row must act on its own stored ID.
            const canvas = document.createElement('canvas');
            const context = canvas.getContext('2d');
            for (const [index, id] of ['kitchen', 'vanity', 'sink', 'door', 'wall'].entries()) {
                const room = id === 'kitchen' ? 'Kitchen' : 'Bathroom';
                const subjectId = 'water-' + room.toLowerCase();
                context.fillStyle = 'hsl(' + index * 60 + ' 80% 50%)';
                context.fillRect(0, 0, canvas.width, canvas.height);
                const saved = await InspectionStore.recordPhoto('Miscellaneous', room, canvas.toDataURL(), {
                    id, fieldCaptureShot: subjectId,
                    guidedLabel: room + ' · ' + (index ? id[0].toUpperCase() + id.slice(1) : 'Overview'),
                    guidedLabelEdited: true,
                    ...(index ? { fieldCaptureNoteId: note } : {}),
                    qualityWarning: id === 'sink' ? 'May be blurry. Hold steady and retake.'
                        : id === 'door' ? 'Very dark. Try more light.' : ''
                });
                if (!saved) throw new Error('Unable to save ' + id);
                const { revision } = InspectionStore.get().photos[id];
                const issue = index <= 1 ? 'Photo appears blurry' : '';
                InspectionStore.note('fieldPhotoReview:' + revision, { subjectId, issue });
            }
            return InspectionStore.get();
        });
        await page.waitForFunction(() => navigator.serviceWorker.controller);
        await page.context().setOffline(true);
        await page.goto(url + '?review=1');
        const row = name => page.locator('#exceptions li').filter({ hasText: name });
        const vanity = row('Bathroom · Vanity');
        const sink = row('Bathroom · Sink');
        const door = row('Bathroom · Door');
        const dialog = page.locator('#reviewPhotoDialog');
        const undo = page.locator('#review').getByRole('button', { name: /undo/i });
        const cdp = await page.context().newCDPSession(page);
        // Native touch events exercise scroll arbitration, pointer cancellation
        // and the synthetic click browsers may deliver after a drag.
        async function swipe(item, dx, dy = 0, end = 'touchEnd') {
            await item.scrollIntoViewIfNeeded();
            await item.evaluate(row => Promise.all(row.getAnimations({ subtree: true }).map(animation => animation.finished)));
            const box = await item.boundingBox();
            const x = box.x + box.width * .9;
            const y = box.y + box.height / 2;
            for (let i = 0; i <= 6; i++) {
                await cdp.send('Input.dispatchTouchEvent', {
                    type: i ? 'touchMove' : 'touchStart',
                    touchPoints: [{ x: x + dx * i / 6, y: y + dy * i / 6 }]
                });
            }
            await cdp.send('Input.dispatchTouchEvent', { type: end, touchPoints: [] });
        }
        const verify = async (...removed) => {
            const record = await page.evaluate(() => InspectionStore.get());
            const expected = Object.keys(initial.photos).filter(id => !removed.includes(id));
            assert.deepEqual(record.observations, initial.observations, 'preserve linked dictation');
            assert.deepEqual(Object.keys(record.photos).sort(), [...expected].sort());
            for (const id of expected) assert.deepEqual(record.photos[id], initial.photos[id]);
            assert.deepEqual(await page.locator('#reviewThumbnails img').evaluateAll(items => items.map(img => img.src)),
                expected.map(id => initial.photos[id].thumbnail), 'preserve the order of thumbnails');
            assert.equal(await page.locator('#exceptions li').count(), 4 - removed.length);
            assert.equal(await dialog.isVisible(), false, 'a swipe should not open the photo');
        };
        await vanity.locator('img').tap();
        await dialog.locator('#retakePhoto').waitFor();
        assert.equal(await dialog.locator('#reviewPhotoTitle').innerText(), 'Bathroom · Vanity');
        await dialog.getByRole('button', { name: 'Close', exact: true }).tap();
        await swipe(vanity, -260, 0, 'touchCancel');
        await verify();
        await swipe(vanity, -80);
        await verify();
        await vanity.getByRole('button', { name: /delete/i }).tap();
        await undo.waitFor();
        await verify('vanity');
        // A full swipe on the next row acts on its photo even after renumbering.
        await swipe(sink, -260);
        await sink.waitFor({ state: 'detached' });
        await verify('vanity', 'sink');
        await undo.tap();
        await sink.waitFor();
        await verify('vanity');
        await undo.tap();
        await vanity.waitFor();
        await verify();
        assert.match(await vanity.innerText(), /Photo 1/);
        assert.ok(await page.evaluate(async () => !!(await InspectionStore.getPhoto('vanity'))));

        await swipe(sink, -260);
        await undo.waitFor();
        await verify('sink');
        await page.reload();
        await vanity.waitFor();
        await verify('sink');
        const retained = await page.evaluate(async () => {
            const deleted = Object.values(InspectionStore.get().deletedItems).find(entry => entry.id === 'sink');
            return !!(await InspectionStore.readStoredAsset(deleted.item.originalKey));
        });
        assert.ok(retained, 'offline deletion preserves the original for recovery');
        await swipe(door, -260);
        assert.equal(await door.getByRole('button', { name: /delete/i }).count(), 0);
        await verify('sink');
        await swipe(vanity, -45, -140);
        assert.ok(await page.evaluate(() => scrollY > 0), 'the list still scrolls vertically');
        await verify('sink');
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
