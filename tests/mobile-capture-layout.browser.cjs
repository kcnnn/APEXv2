const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
    const browser = await chromium.launch({
        ...(process.env.APEX_CHROMIUM ? { executablePath: process.env.APEX_CHROMIUM } : { channel: 'chrome' }),
        args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
    });
    try {
        const portrait = { width: 390, height: 720 };
        const landscape = { width: 720, height: 350 };
        const page = await browser.newPage({ viewport: portrait, hasTouch: true, isMobile: true });
        const url = (process.env.APEX_TEST_URL || 'http://127.0.0.1:8000') + '/inspection-capture.html';
        await page.addInitScript(() => {
            window.SpeechRecognition = class {
                start() { this.onstart(); }
                stop() { this.onend(); }
            };
        });
        await page.goto(url);
        await page.getByRole('button', { name: 'Type opening note' }).tap();
        await page.getByLabel('Opening note', { exact: true }).fill('I am here to inspect a hail loss.');
        await page.getByRole('button', { name: 'Use this note' }).tap();
        await page.getByRole('button', { name: 'Open camera' }).tap();
        await page.getByRole('button', { name: 'Take Risk photo', exact: true }).tap();
        await page.getByRole('button', { name: 'Open camera' }).tap();
        const shutter = page.getByRole('button', { name: 'Take photo' });
        await page.waitForFunction(() => !document.querySelector('#shutter').disabled);
        await page.evaluate(() => { window.originalStream = document.querySelector('video').srcObject; });

        for (const viewport of [portrait, landscape, { width: 320, height: 568 }, portrait]) {
            await page.setViewportSize(viewport);
            await page.evaluate(() => window.scrollTo(0, document.querySelector('#photoLocations').offsetTop));
            for (const id of ['shutter', 'voice', 'addPhoto']) {
                const box = await page.locator('#' + id).boundingBox();
                assert.ok(box.y >= 0 && box.y + box.height <= viewport.height, id + ' is reachable');
                assert.ok(box.height >= 44, id + ' has a touch-sized target');
            }
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
            assert.equal(await page.evaluate(() => document.querySelector('video').srcObject === window.originalStream), true);
            if (viewport === landscape) {
                const preview = await page.locator('#preview').boundingBox();
                const button = await shutter.boundingBox();
                assert.ok(button.x >= preview.x + preview.width, 'landscape shutter is beside the preview');
            }
        }

        await page.getByRole('button', { name: 'Stop voice note' }).tap();
        await page.getByRole('button', { name: 'Type a note' }).tap();
        const note = page.getByLabel('Field note', { exact: true });
        await note.fill('Window screen damaged at front elevation.');
        await page.setViewportSize({ width: 390, height: 400 });
        assert.equal(await note.evaluate(element => element === document.activeElement), true);
        assert.equal(await note.inputValue(), 'Window screen damaged at front elevation.');
        assert.equal(await note.evaluate(element => getComputedStyle(element).fontSize), '16px');
        await page.setViewportSize(landscape);
        assert.equal(await note.inputValue(), 'Window screen damaged at front elevation.');
        assert.equal(await note.evaluate(element => element === document.activeElement), true);
        await page.getByRole('button', { name: 'Save note' }).tap();
        await page.getByText('Note saved on this device.', { exact: true }).waitFor();
        assert.equal(await page.evaluate(() => document.querySelector('video').srcObject === window.originalStream), true);
        await shutter.tap();
        await page.locator('#progressText').getByText('2 photos captured').waitFor();
        console.log('Portrait and landscape camera controls, focus retention, and text entry passed.');
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
