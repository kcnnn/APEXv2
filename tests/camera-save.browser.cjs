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
        await page.addInitScript(() => {
            window.SpeechRecognition = class {
                start() {
                    this.onstart();
                    window.say = transcript => this.onresult({
                        results: [Object.assign([{ transcript }], { isFinal: true })]
                    });
                }
                stop() { this.onend(); }
            };
        });
        await page.goto((process.env.APEX_TEST_URL || 'http://127.0.0.1:8000') + '/inspection-capture.html');
        await page.locator('#typeOpeningNote').tap();
        await page.locator('#openingText').fill('Water damage.');
        await page.locator('#openingFallback button').tap();
        await page.locator('#openCamera').tap();
        await page.waitForFunction(() => !document.querySelector('#shutter').disabled);
        const shutter = page.locator('#shutter');
        const stop = page.getByRole('button', { name: 'Stop voice note', exact: true });
        const start = page.getByRole('button', { name: 'Start voice note', exact: true });
        const overview = 'This is the overview of the bathroom.';
        const sink = 'Here is the sink.';
        await page.evaluate(() => {
            // Simulate an encoder that never calls back. Hold the completion of
            // real original writes separately so dictation ends mid-save.
            HTMLCanvasElement.prototype.toBlob = () => {};
            window.pendingWrites = [];
            const transaction = IDBDatabase.prototype.transaction;
            IDBDatabase.prototype.transaction = function (...args) {
                const tx = transaction.apply(this, args);
                if (tx.mode === 'readwrite') {
                    tx.addEventListener('complete', event => {
                        event.stopImmediatePropagation();
                        window.pendingWrites.push(() => tx.dispatchEvent(new Event('complete')));
                    }, { once: true });
                }
                return tx;
            };
            window.releaseWrites = () => {
                IDBDatabase.prototype.transaction = transaction;
                for (const finish of window.pendingWrites.splice(0).reverse()) finish();
            };
        });
        await page.evaluate(text => window.say(text), overview);
        await shutter.tap();
        await page.waitForFunction(() => window.pendingWrites.length === 1);
        assert.ok(await shutter.isEnabled());
        assert.ok(await page.locator('#closeCamera').isEnabled());
        await stop.tap();
        await start.waitFor();
        assert.ok(await page.evaluate(text => Object.values(InspectionStore.get().observations)
            .some(note => note.details === text), overview), 'Persist the note even while the image is saving');
        await start.tap();
        await page.evaluate(text => window.say(text), sink);
        await shutter.tap();
        await page.waitForFunction(() => window.pendingWrites.length === 2);
        await stop.tap();
        await start.waitFor();
        assert.ok(await shutter.isEnabled());
        await page.locator('#closeCamera').tap();
        await page.evaluate(() => window.releaseWrites());
        const progress = page.locator('#progressText');
        await progress.getByText('2 photos captured', { exact: true }).waitFor();
        await page.reload();
        await progress.getByText('2 photos captured', { exact: true }).waitFor();
        const saved = await page.evaluate(async () => {
            const record = InspectionStore.get();
            return Promise.all(Object.entries(record.photos).map(async ([id, photo]) => {
                const note = record.observations[photo.fieldCaptureNoteId];
                return [photo.fieldCaptureShot, note?.fieldCaptureShot, note?.details, !!(await InspectionStore.getPhoto(id))];
            }));
        });
        assert.deepEqual(saved, [
            ['water-bathroom', 'water-bathroom', overview, true],
            ['water-bathroom', 'water-bathroom', sink, true]
        ]);

        // A failed frame must not create a phantom photo or latch the shutter.
        await page.locator('#openCamera').tap();
        await page.evaluate(() => {
            const encode = HTMLCanvasElement.prototype.toDataURL;
            HTMLCanvasElement.prototype.toDataURL = function () {
                HTMLCanvasElement.prototype.toDataURL = encode;
                throw new Error('Canvas unavailable');
            };
        });
        await shutter.tap();
        await page.locator('#captureStatus').waitFor({ state: 'visible' });
        assert.equal(await progress.textContent(), '2 photos captured');
        assert.equal(await page.evaluate(() => Object.keys(InspectionStore.get().photos).length), 2);
        assert.ok(await shutter.isEnabled());
        assert.ok(await page.locator('#closeCamera').isEnabled());
        await shutter.tap();
        await progress.getByText('3 photos captured', { exact: true }).waitFor();
        assert.ok(await page.locator('#deviceCamera').isHidden());
        await page.locator('#closeCamera').tap();
        await start.waitFor();

        // WebKit can omit the recorder's stop callback. A real transcript still
        // belongs to the first shot and the shutter must work while finishing.
        await page.evaluate(() => {
            window.MediaRecorder = class extends MediaRecorder {
                start() {
                    super.start();
                    this.addEventListener('stop', event => event.stopImmediatePropagation(), { capture: true });
                    window.backupStream = this.stream;
                }
            };
        });
        await page.locator('#openCamera').tap();
        await page.waitForFunction(() => window.backupStream?.active);
        await page.evaluate(() => window.say('This is the bathroom door.'));
        await shutter.tap();
        await stop.tap();
        await page.getByText('Voice note saved.', { exact: true }).waitFor();
        await shutter.tap();
        await progress.getByText('5 photos captured', { exact: true }).waitFor();
        await start.waitFor({ timeout: 7000 });
        assert.equal(await page.evaluate(() => window.backupStream.active), false);
        assert.equal(await page.evaluate(() => {
            const record = InspectionStore.get();
            return record.observations[Object.values(record.photos)[3].fieldCaptureNoteId].details;
        }), 'This is the bathroom door.');
        await page.locator('#closeCamera').tap();

        // A stalled device database should warn, release its pending state,
        // preserve the note and allow the next shutter tap to reconnect.
        await page.reload();
        await page.evaluate(() => {
            const open = indexedDB.open.bind(indexedDB);
            indexedDB.open = () => { indexedDB.open = open; return {}; };
        });
        await page.locator('#openCamera').tap();
        await page.evaluate(() => window.say('This is the tub.'));
        await shutter.tap();
        await stop.tap();
        await start.waitFor();
        await page.locator('#captureStatus').getByText(/Photo not saved/).waitFor({ timeout: 15000 });
        assert.ok(await shutter.isEnabled());
        assert.equal(await page.evaluate(() => InspectionStore.isSaving()), false);
        assert.equal(await page.evaluate(() => Object.keys(InspectionStore.get().photos).length), 5);
        assert.ok(await page.evaluate(() => Object.values(InspectionStore.get().observations)
            .some(note => note.details === 'This is the tub.')));
        await shutter.tap();
        await progress.getByText('6 photos captured', { exact: true }).waitFor();
        assert.deepEqual(errors, []);
        console.log('Camera and voice controls remain usable during delayed photo saves and recover after a failed frame.');
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
