const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { chromium } = require('playwright');

(async () => {
    const browser = await chromium.launch({
        ...(process.env.APEX_CHROMIUM ? { executablePath: process.env.APEX_CHROMIUM } : { channel: 'chrome' }),
        args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
    });
    try {
        const context = await browser.newContext({ viewport: { width: 390, height: 720 }, hasTouch: true });
        const page = await context.newPage();
        const issue = 'Risk photo needs a wider view of the insured property.';
        let checks = 0;
        await context.route('https://api.openai.com/v1/responses', route => {
            const { instructions, input } = route.request().postDataJSON();
            assert.match(instructions, /A ground-only shot, tight crop of a wall or door/);
            assert.equal(input[0].content[0].text, 'Expected subject: Risk');
            const text = JSON.stringify({ issue: checks++ === 0 ? issue : '' });
            return route.fulfill({ json: { output: [{ content: [{ type: 'output_text', text }] }] } });
        });

        const base = process.env.APEX_TEST_URL || 'http://127.0.0.1:8000';
        const capture = base + '/inspection-capture.html';
        await page.goto(capture);
        await page.evaluate(async () => {
            await navigator.serviceWorker.ready;
            InspectionStore.note('fieldCapture', { loss: 'hail', active: 'risk', taps: 0, ai: true });
            localStorage.setItem('chatgpt_api_key', 'sk-test');
        });
        await page.waitForFunction(() => navigator.serviceWorker.controller);
        await context.setOffline(true);
        await page.reload();
        await page.getByRole('button', { name: 'Open camera' }).tap();
        for (const id of ['voice', 'typeVoiceNote', 'addPhoto', 'subjects', 'closeCamera']) {
            assert.equal(await page.locator('#' + id).isVisible(), false, id + ' is hidden during Risk capture');
        }
        await page.getByRole('button', { name: 'Take Risk photo', exact: true }).tap();
        await page.locator('#cameraPanel').waitFor({ state: 'hidden' });
        assert.equal(await page.locator('#preview').evaluate(video => video.srcObject), null);
        await page.locator('#progressText').getByText('1 photo captured').waitFor();
        assert.equal(checks, 0);
        await page.locator('#cameraTarget').getByText('Front elevation', { exact: true }).waitFor();
        await page.getByRole('button', { name: 'Start voice note' }).waitFor();
        assert.equal(await page.evaluate(() => InspectionStore.get().notes.fieldCapture.active), 'front');
        await page.reload();
        await page.locator('#cameraTarget').getByText('Front elevation', { exact: true }).waitFor();

        await page.goto(base + '/inspection-review.html');
        const reportStatus = page.locator('#reportRiskStatus');
        await reportStatus.getByText('Risk photo quality check pending.').waitFor();
        await context.setOffline(false);
        const reportWarning = 'Risk photo needs a retake. ' + issue;
        await reportStatus.getByText(reportWarning).waitFor();
        const downloadReady = page.waitForEvent('download');
        await page.getByRole('button', { name: 'Download report' }).click();
        const download = await downloadReady;
        assert.ok((await readFile(await download.path(), 'utf8')).includes(reportWarning));

        await page.goto(capture + '?review=1');
        await page.getByRole('button', { name: 'Risk ' + issue }).tap();
        await page.getByRole('button', { name: 'Take Risk photo', exact: true }).tap();
        await page.getByRole('heading', { name: 'Field review' }).waitFor();
        await page.waitForFunction(() => {
            const record = InspectionStore.get();
            const replacement = Object.values(record.photos).find(photo => photo.fieldCaptureRetakeOf);
            return replacement && record.notes['fieldPhotoReview:' + replacement.revision]?.issue === '';
        });
        await page.getByText('No photo issues flagged', { exact: true }).waitFor();
        assert.equal(checks, 2);
        await page.goto(base + '/inspection-review.html');
        await reportStatus.waitFor({ state: 'hidden' });
        console.log('Risk shutter closes, report reviews on reconnect, and a good retake clears the flag.');
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
