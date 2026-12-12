const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
    const browser = await chromium.launch({
        ...(process.env.APEX_CHROMIUM ? { executablePath: process.env.APEX_CHROMIUM } : { channel: 'chrome' })
    });
    try {
        const page = await browser.newPage();
        const base = process.env.APEX_TEST_URL || 'http://127.0.0.1:8000';
        const capture = base + '/inspection-capture.html';
        await page.goto(capture);
        await page.evaluate(async () => {
            InspectionStore.note('fieldCapture', { loss: 'hail', locationWorkflow: 'automatic', active: 'risk' });
            const image = document.createElement('canvas').toDataURL();
            const saved = await InspectionStore.recordPhoto('Miscellaneous', 'Risk', image, {
                id: 'legacy-risk', fieldCaptureShot: 'risk', qualityWarning: 'Photo appears blurry'
            });
            if (!saved) throw new Error('Could not seed the saved Risk photo.');
        });
        await page.goto(capture + '?review=1');
        await page.locator('#reviewThumbnails').getByRole('button', { name: 'Risk', exact: true }).waitFor();
        await page.locator('#exceptions').waitFor({ state: 'hidden' });
        await page.getByRole('button', { name: 'Back to capture' }).click();
        await page.getByRole('button', { name: 'Open camera' }).waitFor();
        assert.equal(await page.evaluate(() => InspectionStore.get().notes.fieldCapture.active), 'auto');
        await page.goto(base + '/inspection-review.html');
        await page.getByRole('heading', { name: 'Risk', exact: true }).waitFor();
        assert.equal(await page.getByText(/Risk photo needs a retake/).count(), 0);
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
