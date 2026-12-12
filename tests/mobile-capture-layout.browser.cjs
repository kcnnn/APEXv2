const assert = require('node:assert/strict');
const { chromium } = require('playwright');

async function checkViewfinder(browser, url, portrait, landscape) {
    const page = await browser.newPage({ viewport: portrait, hasTouch: true, isMobile: true });
    await page.addInitScript(() => {
        window.SpeechRecognition = class {
            start() {
                this.onstart();
                this.onresult({ results: [[{ transcript: 'Here is the overview of the bathroom.' }]] });
            }
            stop() { this.onend(); }
        };
        // Chromium's built-in test camera stays landscape even on a portrait phone.
        const source = document.createElement('canvas');
        const ctx = source.getContext('2d');
        window.rotateFeed = (width, height) => {
            source.width = width;
            source.height = height;
            ctx.fillStyle = '#4477aa';
            ctx.fillRect(0, 0, width, height);
            ctx.fillStyle = 'red';
            ctx.fillRect(0, 0, 24, 24);
            ctx.fillRect(width - 24, height - 24, 24, 24);
        };
        window.rotateFeed(540, 960);
        const getMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        navigator.mediaDevices.getUserMedia = async options => {
            if (!options.video) return getMedia(options);
            const feed = window.feed = source.captureStream(10);
            // Chromium only sends a frame for a canvas that is still being painted.
            const timer = setInterval(() => feed.active ? ctx.fillRect(0, 0, 1, 1) : clearInterval(timer), 80);
            return feed;
        };
    });
    await page.goto(url);
    await page.locator('#typeOpeningNote').tap();
    await page.locator('#openingText').fill('Water damage in the bathroom.');
    await page.locator('#openingFallback button').tap();
    await page.locator('#openCamera').tap();
    for (const viewport of [portrait, landscape]) {
        if (viewport === landscape) {
            await page.setViewportSize(landscape);
            await page.evaluate(() => window.rotateFeed(960, 540));
        }
        await page.waitForFunction(width => document.querySelector('#preview').videoWidth === width &&
            !document.querySelector('#shutter').disabled, viewport === portrait ? 540 : 960);
        const frame = await page.locator('#preview').evaluate(video => {
            // Measure the picture itself, excluding any black bars in the video element.
            const rect = video.getBoundingClientRect();
            const scale = Math.min(rect.width / video.videoWidth, rect.height / video.videoHeight);
            const width = video.videoWidth * scale, height = video.videoHeight * scale;
            const fits = ['contain', 'scale-down'].includes(getComputedStyle(video).objectFit) ||
                (Math.abs(width - rect.width) < 1 && Math.abs(height - rect.height) < 1);
            const visible = rect.x >= -1 && rect.y >= -1 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1 &&
                [-.45, 0, .45].every(offset => document.elementFromPoint(
                    rect.x + rect.width / 2 + width * offset, rect.y + rect.height / 2) === video);
            return { width, height, fits, visible, overflow: document.documentElement.scrollWidth > innerWidth };
        });
        const size = Math.round(frame.width) + '×' + Math.round(frame.height) + ' on ' + viewport.width + '×' + viewport.height;
        assert.ok(frame.fits && frame.visible && !frame.overflow, 'complete camera frame fits on screen, ' + size);
        assert.ok(frame.height >= viewport.height * .7, 'live picture should fill at least 70% of screen height, ' + size);
        if (viewport === portrait) assert.ok(frame.width >= portrait.width * .8, 'expected at least 80% portrait width, ' + size);
        assert.match(await page.locator('#voiceText').inputValue(), /overview of the bathroom/);
        for (const id of ['voice', 'shutter', 'voiceText']) {
            assert.ok(await page.locator('#' + id).evaluate(element => {
                const box = element.getBoundingClientRect();
                return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
            }), id + ' is visible and reachable without scrolling');
        }
        if (viewport === portrait) await page.locator('#shutter').tap();
    }
    await page.getByRole('button', { name: 'Stop voice note' }).tap();
    await page.locator('#cameraPrompts').tap();
    const meter = page.locator('#fieldFollowups').getByRole('button', { name: /moisture meter/ });
    await meter.waitFor();
    assert.ok(await page.evaluate(() => scrollY > 0), 'the shortcut reveals the section prompts');
    await meter.tap();
    await page.waitForFunction(() => scrollY === 0);
    assert.match(await page.locator('#cameraTarget').innerText(), /moisture meter/);
    assert.ok(await page.evaluate(() => document.querySelector('#preview').srcObject === window.feed),
        'choosing a follow-up restores the full viewfinder without restarting the stream');
    await page.locator('#closeCamera').tap();
    assert.equal(await page.evaluate(() => window.feed.active), false);
    await page.waitForFunction(() => Object.values(InspectionStore.get().photos)[0]?.storageStatus === 'saved');
    const original = await page.evaluate(async () => {
        const image = new Image();
        image.src = await InspectionStore.getPhoto(Object.keys(InspectionStore.get().photos)[0]);
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(image, 0, 0);
        const redAt = (x, y) => ctx.getImageData(x, y, 1, 1).data[0] > 220;
        return [image.width, image.height, redAt(8, 8), redAt(image.width - 8, image.height - 8)];
    });
    assert.deepEqual(original, [540, 960, true, true], 'full-resolution portrait original retains both corner markers');
    await page.close();
}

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
        await page.locator('#progressText').getByText('1 photo captured').waitFor();
        await page.close();
        await checkViewfinder(browser, url, portrait, landscape);
        console.log('Portrait and landscape camera controls, focus retention, and text entry passed.');
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
