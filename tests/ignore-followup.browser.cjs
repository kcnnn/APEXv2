const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
    const browser = await chromium.launch(process.env.APEX_CHROMIUM
        ? { executablePath: process.env.APEX_CHROMIUM } : { channel: 'chrome' });
    try {
        const page = await browser.newPage({ viewport: { width: 390, height: 740 }, isMobile: true, hasTouch: true });
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const base = process.env.APEX_TEST_URL || 'http://127.0.0.1:8000';
        await page.goto(base + '/inspection-capture.html');
        const original = await page.evaluate(async () => {
            const active = 'water-bathroom';
            InspectionStore.note('fieldCapture', {
                loss: 'water', locationWorkflow: 'automatic', active, activeSection: active, waterRoom: active
            });
            for (const location of ['Bathroom', 'Kitchen']) {
                const fieldCaptureShot = 'water-' + location.toLowerCase();
                InspectionStore.saveObservation({
                    section: 'Miscellaneous', location, fieldCaptureShot, dictated: true,
                    details: 'Here are the baseboards and door casing.'
                });
                const image = document.createElement('canvas').toDataURL();
                const saved = await InspectionStore.recordPhoto('Miscellaneous', location, image, {
                    id: fieldCaptureShot, fieldCaptureShot, guidedLabel: location + ' · Overview'
                });
                if (!saved) throw new Error('Could not save the ' + location + ' photo.');
            }
            return InspectionStore.get();
        });
        const casing = list => page.locator('#' + list + ' li').filter({ hasText: /Bathroom · .*door casing/i });
        const kitchen = page.locator('#reviewFollowups li').filter({ hasText: /Kitchen · .*door casing/i });
        const baseboard = page.locator('#fieldFollowups li').filter({ hasText: /Bathroom · .*baseboard/i });
        await page.reload();
        await casing('fieldFollowups').waitFor();
        await page.locator('#reviewButton').tap();
        await casing('reviewFollowups').getByRole('button', { name: 'Ignore', exact: true }).tap();
        assert.equal(await casing('reviewFollowups').count(), 0);
        await kitchen.waitFor();
        await page.locator('#backButton').tap();
        await baseboard.waitFor();
        assert.equal(await casing('fieldFollowups').count(), 0);

        await page.reload();
        await baseboard.waitFor();
        assert.equal(await casing('fieldFollowups').count(), 0);
        const saved = await page.evaluate(() => InspectionStore.get());
        assert.deepEqual(saved.photos, original.photos);
        assert.deepEqual(saved.observations, original.observations);
        assert.ok(!Object.keys(saved.notes).some(key => /^(fieldPhotoReview|waterEvidenceConfirmed):/.test(key)),
            'Ignoring a suggestion cannot create evidence of a measurement.');

        await page.locator('#reviewButton').tap();
        await kitchen.waitFor();
        assert.equal(await casing('reviewFollowups').count(), 0);
        await page.locator('#ignoredFollowups summary').tap();
        await casing('ignoredFollowups').getByRole('button', { name: 'Restore', exact: true }).tap();
        await casing('reviewFollowups').waitFor();
        await kitchen.waitFor();
        await page.locator('#backButton').tap();
        await casing('fieldFollowups').waitFor();
        assert.deepEqual(errors, []);
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
