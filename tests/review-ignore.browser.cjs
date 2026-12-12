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
        const original = await page.evaluate(async () => {
            const subjectId = 'water-kitchen';
            InspectionStore.note('fieldCapture', {
                loss: 'water', locationWorkflow: 'automatic',
                active: subjectId, activeSection: subjectId, waterRoom: subjectId
            });
            const canvas = document.createElement('canvas');
            const context = canvas.getContext('2d');
            for (const [index, id] of ['Overview', 'Sink', 'Drawer', 'Door'].entries()) {
                context.fillStyle = 'hsl(' + index * 60 + ' 80% 50%)';
                context.fillRect(0, 0, canvas.width, canvas.height);
                const saved = await InspectionStore.recordPhoto('Miscellaneous', 'Kitchen', canvas.toDataURL(), {
                    id, fieldCaptureShot: subjectId, guidedLabel: 'Kitchen · ' + id, guidedLabelEdited: true,
                    qualityWarning: id === 'Door' ? 'Very dark. Try more light.' : ''
                });
                if (!saved) throw new Error('Unable to save ' + id);
                const { revision } = InspectionStore.get().photos[id];
                const issue = id === 'Overview' ? 'Photo may show a different subject'
                    : id === 'Door' ? '' : 'Photo appears blurry';
                InspectionStore.note('fieldPhotoReview:' + revision, { subjectId, issue });
            }
            return InspectionStore.getPhoto('Sink');
        });

        await page.goto(url + '?review=1');
        const dialog = page.locator('#reviewPhotoDialog');
        const close = async () => {
            if (await dialog.isVisible()) await dialog.getByRole('button', { name: 'Close', exact: true }).tap();
        };
        const ignore = dialog.getByRole('button', { name: /^Ignore( warning)?$/i });
        const restore = dialog.getByRole('button', { name: 'Restore warning', exact: true });
        const thumbnail = name => page.locator('#reviewThumbnails').getByRole('button', { name: 'Kitchen · ' + name, exact: true });
        const row = name => page.locator('#exceptions li').filter({ hasText: 'Kitchen · ' + name });
        const flags = async (...expected) => {
            await thumbnail('Overview').waitFor();
            assert.equal(await page.locator('#exceptions li').count(), expected.length);
            assert.equal(await page.locator('#reviewThumbnails button').count(), 4);
            for (const name of ['Overview', 'Sink', 'Drawer', 'Door']) {
                assert.equal(await row(name).count(), Number(expected.includes(name)), name);
                assert.equal(await thumbnail(name).evaluate(el => el.hasAttribute('data-flagged')), expected.includes(name), name);
            }
        };

        // A mismatch in an older record should disappear without opening or rechecking it.
        await flags('Sink', 'Drawer', 'Door');
        await thumbnail('Overview').tap();
        assert.doesNotMatch(await dialog.innerText(), /different subject/i);
        assert.equal(await ignore.isVisible(), false);
        assert.equal(await restore.isVisible(), false);
        await close();

        // Keep the selected photo without suppressing another copy of the same warning.
        await row('Sink').locator('img').tap();
        assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), 'photo actions fit the mobile dialog');
        await ignore.tap();
        await close();
        await flags('Drawer', 'Door');
        // Updating an AI review must not overwrite the adjuster's decision.
        await page.evaluate(() => {
            const { revision } = InspectionStore.get().photos.Sink;
            InspectionStore.note('fieldPhotoReview:' + revision, {
                subjectId: 'water-kitchen', issue: 'Photo appears blurry', waterSubject: 'Sink'
            });
        });
        await page.reload();
        await flags('Drawer', 'Door');
        assert.equal(await page.evaluate(() => InspectionStore.getPhoto('Sink')), original);
        await thumbnail('Sink').tap();
        assert.doesNotMatch(await dialog.locator('#reviewPhotoIssue').innerText(), /appears blurry/i);
        await restore.tap();
        await close();
        await flags('Sink', 'Drawer', 'Door');

        // A device warning can be ignored, too. A replacement with the same ID gets a fresh review.
        await thumbnail('Door').tap();
        await ignore.tap();
        await close();
        await page.reload();
        await flags('Sink', 'Drawer');
        // The workspace must respect the same decision for this photo.
        await page.goto(new URL('inspection-workspace.html?stage=misc', url).href);
        const workspacePhoto = page.locator('#guidedPhotos button[data-photo-id="Door"]');
        await workspacePhoto.waitFor();
        assert.equal(await page.locator('#guidedPhotos .guided-photo-warning').count(), 0);
        await workspacePhoto.tap();
        await page.getByRole('button', { name: 'Restore warning' }).tap();
        await page.locator('#guidedPhotoWarning').getByText('Very dark. Try more light.').waitFor();
        await page.getByRole('button', { name: 'Ignore', exact: true }).tap();
        await page.goto(url + '?review=1');
        await flags('Sink', 'Drawer');
        assert.ok(await page.evaluate(() => InspectionStore.recordPhoto('Miscellaneous', 'Kitchen',
            document.createElement('canvas').toDataURL(), {
                id: 'Door', fieldCaptureShot: 'water-kitchen', guidedLabel: 'Kitchen · Door',
                qualityWarning: 'Very dark. Try more light.'
            })));
        await page.reload();
        await flags('Sink', 'Drawer', 'Door');
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
