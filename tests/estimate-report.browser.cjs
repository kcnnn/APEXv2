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
                section: 'Miscellaneous', location: 'Bathroom', details: 'Water staining under the sink.'
            });
            store.sectionState('Roof overview', 'not-started');
            store.note('reportObservationSummary', {
                signature: JSON.stringify([store.get().id, [{
                    area: 'Miscellaneous', source: 'Inspector observation', location: 'Bathroom',
                    details: 'Water staining under the sink.', measurement: ''
                }]]),
                sentences: ['The inspector noted water staining.']
            });
        });
        await page.reload();
        await page.locator('#reviewSummaryBody').getByText(/For Bathroom, I noted.*Water staining under the sink/).waitFor();
        const sections = page.locator('#reviewContent .review-section h2');
        assert.deepEqual(await sections.allTextContents(), ['Miscellaneous']);
        const [bathroomReport] = await Promise.all([
            page.waitForEvent('download'),
            page.getByRole('button', { name: 'Download report' }).click()
        ]);
        const bathroomHtml = await readFile(await bathroomReport.path(), 'utf8');
        assert.match(bathroomHtml, /For Bathroom, I noted.*Water staining under the sink/);
        assert.doesNotMatch(bathroomHtml, /The inspector noted/);
        assert.doesNotMatch(bathroomHtml, /<h2>(Roof edge|Roof overview|Elevations|Shingles)<\/h2>/);
        await page.evaluate(() => {
            InspectionStore.note('insuredInterview', { damageNotes: 'Insured reported water under the sink.' });
            InspectionStore.markNotPresent('Accessories', 'Gutter guard', 'No gutter guard present.');
        });
        await page.getByRole('heading', { name: 'Insured discussion' }).waitFor();
        await page.locator('#reviewSummaryBody').getByText(/The insured reported.*water under the sink/).waitFor();
        await page.getByRole('heading', { name: 'Gutter guard' }).waitFor();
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
                details: 'Replace 16 linear feet of gutter.',
                aiReview: { status: 'needs_detail', summary: 'Gutter profile needs a close-up.', checks: [] }
            });
            store.saveObservation({
                id: 'finding', section: 'Elevations',
                details: 'Downspout is plastic and painted. Mechanical dent on door.'
            });
        });
        await sections.getByText('Roof edge', { exact: true }).waitFor();
        await page.locator('[data-section="Roof edge"] article.review-note article.review-note')
            .getByText(/Gutter profile needs a close-up/).waitFor();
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

        await page.route('https://api.openai.com/v1/responses', route => {
            const request = route.request().postDataJSON();
            assert.match(request.instructions, /first-person voice/);
            const entries = JSON.parse(request.input[0].content);
            const items = entries.map(entry => ({
                id: entry.id,
                text: entry.source === 'Reported by the insured' ? 'The insured reported water under the sink.'
                    : entry.location === 'Bathroom' ? 'I observed staining under the bathroom sink.'
                    : 'The inspector noted this finding.'
            }));
            return route.fulfill({ json: {
                status: 'completed', output: [{ type: 'message', role: 'assistant',
                    content: [{ type: 'output_text', text: JSON.stringify({ items }) }] }]
            } });
        });
        await page.evaluate(() => {
            localStorage.setItem('chatgpt_api_key', 'sk-test');
            localStorage.setItem('apex-guided-openai', 'enabled');
        });
        await page.reload();
        const summary = page.locator('#reviewSummaryBody');
        await summary.getByText('I observed staining under the bathroom sink.', { exact: true }).waitFor();
        await summary.getByText(/I noted.*Replace 16 linear feet of gutter/).waitFor();
        assert.doesNotMatch(await summary.innerText(), /The inspector noted/);
        console.log('Xactimate scope, persisted edits, and report download passed.');
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
