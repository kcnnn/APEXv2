const assert = require('node:assert/strict');
const { chromium } = require('playwright');
(async () => {
    const browser = await chromium.launch(process.env.APEX_CHROMIUM
        ? { executablePath: process.env.APEX_CHROMIUM } : { channel: 'chrome' });
    try {
        const page = await browser.newPage({viewport:{width:390,height:844}});
        const home = (process.env.APEX_TEST_URL || 'http://127.0.0.1:8000') + '/index.html';
        await page.goto(home);
        await page.evaluate(() => {InspectionStore.property({address:'Test address'});InspectionStore.note('fieldDraft',{details:'Keep my draft'});localStorage.setItem('claude_api_key','synthetic-test-key');});
        const before = await page.evaluate(() => InspectionStore.get().id);
        await page.locator('.home-intro .home-primary').click();
        assert.equal(await page.locator('#workspaceChoice').isVisible(),true);
        await page.locator('#workspaceCancel').click();
        assert.equal(await page.evaluate(() => InspectionStore.get().id),before);
        await page.locator('.home-intro .home-primary').click();
        await page.locator('#workspaceContinue').click();
        await page.waitForURL('**/inspection-capture.html');
        assert.equal(await page.evaluate(() => InspectionStore.get().notes.fieldDraft.details),'Keep my draft');
        await page.getByText('Background review settings', { exact: true }).click();
        const transcription = page.getByRole('checkbox', { name: /transcribe queued voice recordings/ });
        assert.equal(await page.getByRole('checkbox', { name: /label and check field photos/ }).count(), 0);
        assert.equal(await transcription.isChecked(), false);
        await transcription.check();
        await page.goto(home);
        await page.locator('.home-intro .home-primary').click();
        page.once('dialog', dialog=>dialog.dismiss());
        await page.locator('#workspaceNew').click();
        assert.equal(await page.evaluate(() => InspectionStore.get().id),before);
        page.once('dialog', dialog=>dialog.accept());
        await page.locator('#workspaceNew').click();
        await page.waitForURL('**/inspection-capture.html');
        assert.notEqual(await page.evaluate(() => InspectionStore.get().id),before);
        assert.deepEqual(await page.evaluate(() => InspectionStore.get().notes),{});
        assert.equal(await page.evaluate(() => localStorage.getItem('claude_api_key')),'synthetic-test-key');
        await page.getByText('Background review settings', { exact: true }).click();
        assert.equal(await transcription.isChecked(), true);
        await transcription.uncheck();
        await page.goto(home);
        await page.locator('.home-intro .home-primary').click();
        page.once('dialog', dialog => dialog.accept());
        await page.locator('#workspaceNew').click();
        await page.waitForURL('**/inspection-capture.html');
        await page.getByText('Background review settings', { exact: true }).click();
        assert.equal(await page.getByRole('checkbox', { name: /label and check field photos/ }).count(), 0);
        assert.equal(await transcription.isChecked(), false);
        console.log('Workspace choices preserve claim data and browser-wide AI preferences.');
    } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
