const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { chromium } = require('playwright');

(async () => {
    const browser = await chromium.launch(process.env.APEX_CHROMIUM
        ? { executablePath: process.env.APEX_CHROMIUM } : { channel: 'chrome' });
    try {
        const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
        const baseURL = process.env.APEX_TEST_URL || 'http://127.0.0.1:8000';
        await page.goto(baseURL + '/inspection-review.html');
        await page.evaluate(() => {
            const store = window.InspectionStore;
            store.saveObservation({
                id: 'scope', section: 'Elevations', location: 'Front elevation',
                details: 'The downspout is plastic. Replace three gutter splashguards.'
            });
            store.saveObservation({
                id: 'explicit-code', section: 'Roof edge', location: 'Rear elevation',
                details: 'Xactimate code SFG GSG, Replace 2 EA damaged gutter splashguards.'
            });
            store.saveObservation({
                id: 'uncoded', section: 'Roof edge', location: 'Left elevation',
                details: 'Replace 16 linear feet of gutter.'
            });
            store.saveObservation({
                id: 'finding', section: 'Elevations',
                details: 'Downspout is plastic and painted. Mechanical dent on door.'
            });
        });
        const cards = page.locator('#estimateRows article');
        const known = cards.filter({ hasText: 'Replace three' });
        await known.getByRole('heading', { name: /SFG GSG/ }).waitFor();
        assert.match(await known.innerText(), /3 EA/);
        assert.match(await cards.filter({ hasText: 'Replace 2 EA' }).innerText(), /Rear elevation/);
        const draft = cards.filter({ hasText: 'Replace 16' });
        assert.match(await draft.innerText(), /Code to confirm/);
        assert.match(await draft.innerText(), /16 LF/);
        assert.equal(await cards.count(), 3);

        await known.getByRole('button', { name: 'Edit' }).click();
        await page.getByLabel('Quantity', { exact: true }).fill('4');
        await page.getByRole('button', { name: 'Save line item' }).click();
        await page.reload();
        await known.getByText('4 EA', { exact: true }).waitFor();

        const [download] = await Promise.all([
            page.waitForEvent('download'),
            page.getByRole('button', { name: 'Download report' }).click()
        ]);
        const html = await readFile(await download.path(), 'utf8');
        assert.match(html, /Xactimate line items/);
        assert.match(html, /SFG GSG · Replace three gutter splashguards/);
        assert.match(html, />4 EA</);
        assert.match(html, /Code to confirm · Replace 16 linear feet/);
        assert.doesNotMatch(html, /id="estimateForm"/);
        await known.getByRole('button', { name: 'Remove' }).click();
        await page.reload();
        assert.equal(await known.count(), 0);
        console.log('Xactimate scope, persisted edits, and report download passed.');
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
