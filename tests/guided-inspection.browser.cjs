const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { chromium } = require('playwright');

(async () => {
    const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
    try {
        const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.addInitScript(() => {
            localStorage.setItem('claude_api_key', 'sk-ant-legacy-test-key');
            window.SpeechRecognition = class {
                start() {}
                stop() {
                    this.onresult({ resultIndex: 0, results: [
                        Object.assign([{ transcript: 'Downspout is painted aluminum, measures 3 inches, and has no visible damage.' }], { isFinal: true })
                    ] });
                    this.onend();
                }
            };
        });

        let photoRequests = 0;
        let focusedScans = 0;
        let damageComparisons = 0;
        let rejectStageRequest = false;
        await page.route('https://api.openai.com/v1/responses', async route => {
            const { input, instructions, model, store } = route.request().postDataJSON();
            assert.equal(model, 'gpt-4.1');
            assert.equal(store, false);
            if (instructions.startsWith('Rewrite each property inspection entry')) {
                const source = JSON.parse(input[0].content);
                const items = source.map(({ id, details }) => ({
                    id, text: details === 'drip edge painted has felt underlayment single layer shingle'
                        ? 'The drip edge is painted. The roof has felt underlayment and a single layer of shingles.' : details
                }));
                await route.fulfill({ json: { status: 'completed', output: [{ type: 'message', role: 'assistant',
                    content: [{ type: 'output_text', text: JSON.stringify({ items }) }] }] } });
                return;
            }
            if (instructions.startsWith('Verify whether an existing candidate photo')) {
                damageComparisons++;
                const description = JSON.parse(input[0].content[0].text).flaggedDamage;
                const images = input[0].content.filter(block => block.type === 'input_image');
                let matchingPhoto = 1;
                if (description === 'dent at the lower-right corner of the door') {
                    matchingPhoto = images.length === 2 ? 2 : null;
                } else if (description.includes('mechanical dent')) {
                    matchingPhoto = 1;
                } else {
                    assert.equal(images.length, 2);
                    assert.equal(description, 'siding puncture left of the window');
                }
                await route.fulfill({ json: { status: 'completed', output: [{ type: 'message', role: 'assistant',
                    content: [{ type: 'output_text', text: JSON.stringify({ matchingPhoto, damageClearlyVisible: matchingPhoto !== null, closeViewOfDamage: !description.includes("mechanical dent"), visualEvidence: "The mark is visible at the specified location." }) }] }] } });
                return;
            }
            if (instructions.startsWith('Look specifically for a downspout')) {
                focusedScans++;
                const result = { downspoutVisible: true, summary: 'White rectangular downspout at the left corner.' };
                await route.fulfill({ json: { status: 'completed', output: [{ type: 'message', role: 'assistant',
                    content: [{ type: 'output_text', text: JSON.stringify(result) }] }] } });
                return;
            }
            assert.match(instructions, /A lifted edge or exposed underside alone does not show a loose shingle/);
            assert.equal(route.request().headers().authorization, 'Bearer sk-proj-synthetic-test-key');
            const [first] = input[0].content;
            let result;
            if (first.type === 'input_image') {
                assert.match(first.image_url, /^data:image\/jpeg;base64,/);
                const measurement = ++photoRequests === 3;
                result = { summary: measurement ? 'White rectangular downspout with a readable ruler.' : photoRequests === 2 ? 'Window close-up.' : photoRequests === 5 ? 'Black round downspout.' : 'White rectangular downspout.',
                    downspoutVisible: photoRequests >= 3 && photoRequests < 6, downspoutMeasurementVisible: measurement, downspoutSizeInches: measurement ? 3 : null, gutterVisible: photoRequests === 1,
                    visibleDamage: [5, 6].includes(photoRequests)
                        ? [{ description: 'siding puncture left of the window', needsCloseUp: photoRequests === 5 }] : [] };
            } else {
                assert.match(instructions, /omit any loose-shingle or repair follow-up based on that lift/);
                const { stage, notes, photos, downspoutReferences } = JSON.parse(first.text);
                const sameDownspout = stage === 'Right elevation' && photos.length > 0;
                const differentDownspout = stage === 'Rear elevation' && photos.length > 0;
                if (sameDownspout || differentDownspout) {
                    assert.match(downspoutReferences[0].summary, /White rectangular downspout/);
                }
                const hasMeasurement = photos.some(photo => photo.downspoutMeasurementVisible);
                result = { labels: photos.map(({ photo }) => ({ photo, subject: ['', 'Window', 'Downspout'][photo - 1] ?? 'Door', view: ['Overview', 'Close-up', 'Detail'][photo - 1] ?? 'Detail' })),
                    downspoutPhotoChecks: hasMeasurement || notes.includes('Fallback')
                        ? [] : ['Photograph the downspout with a readable tape measure.'],
                    downspoutMissingNoteFields: !notes.includes('painted') ? (hasMeasurement ? ['size', 'paint'] : ['paint']) : [],
                    checks: stage === 'Roof edge' ? ['Photograph the full roof edge.', 'Inspect the downspout.'] : [],
                    gutterChecks: stage === 'Roof edge' ? ['Take a gutter measurement photo.'] : [], differentDownspout,
                    reportedDamage: notes.includes('small dent at the lower-right corner of the door') ?
                        [{ quote: 'small dent at the lower-right corner of the door', description: 'dent at the lower-right corner of the door' }] : [],
                    damageCloseUps: differentDownspout ? [{ photo: 1, damage: 1 }] : [{ photo: 99, damage: 1 }] };
                if (notes.includes('Downspout is plastic and painted')) {
                    result.downspoutMissingNoteFields = ['material', 'paint'];
                }
                if (notes.includes('mechanical damage to the bottom right corner')) {
                    result.checks.push('No actionable follow-ups; overview and noted damage are documented.');
                    result.downspoutPhotoChecks = [];
                    result.reportedDamage = [{ quote: 'mechanical damage to the bottom right corner of the metal door', description: 'door dent' }];
                }
                if (sameDownspout) {
                    assert.match(instructions, /A usable overview and a note such as "no damage" can satisfy an elevation/);
                    result.checks.push('Photograph a close-up of a relevant feature.');
                }
                if (stage === 'Roof edge') result.labels[0] = { photo: 1, subject: 'Gutter', view: 'Close-up' };
                if (differentDownspout) result.downspoutPhotoChecks = ['Photograph the black round downspout with a tape.'];
                if (rejectStageRequest) {
                    await route.fulfill({ status: 503, body: '{}' });
                    return;
                }
            }
            await route.fulfill({ json: { status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: JSON.stringify(result) }] }] } });
        });
        const baseURL = process.env.APEX_TEST_URL || 'http://127.0.0.1:8000';
        await page.goto(`${baseURL}/inspection-workspace.html`);
        await page.getByRole('link', { name: 'Configure OpenAI' }).click();
        await page.getByRole('heading', { name: 'OpenAI API Key Setup' }).waitFor();
        await page.locator('#apiKey').fill('sk-ant-rejected');
        await page.locator('#saveApiKeyButton').click();
        await page.getByText('Enter an OpenAI API key beginning with sk-.', { exact: true }).waitFor();
        await page.locator('#apiKey').fill('sk-proj-synthetic-test-key');
        await page.locator('#saveApiKeyButton').click();
        await page.waitForURL(url => url.pathname.endsWith('/inspection-workspace.html'));
        const locator = id => page.locator(`#guided${id}`);
        const title = () => locator('Title').innerText();
        const waitFor = message => locator('Status').getByText(message, { exact: false }).waitFor();
        const png = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1]);
        const file = name => ({ name, mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });

        assert.equal(await title(), 'Front elevation');
        await locator('Enable').click();
        await locator('Camera').click();
        await locator('Shutter').click();
        await locator('CaptureStatus').getByText('1 photo taken and saved.', { exact: true }).waitFor();
        await locator('Shutter').click();
        await locator('CaptureStatus').getByText('2 photos taken and saved.', { exact: true }).waitFor();
        const warning = await page.evaluate(async () => {
            const { cameraPhotoWarning } = await import('./inspection-photo-quality.js');
            const canvas = document.createElement('canvas');
            canvas.getContext('2d').fillRect(0, 0, canvas.width, canvas.height);
            return cameraPhotoWarning(canvas);
        });
        assert.match(warning, /Very dark/);
        await locator('Done').click();
        await waitFor('then dictate or type');
        assert.equal(photoRequests, 0);
        await locator('Notes').fill('Front elevation no hail damage there is mechanical damage to the bottom right corner of the metal door');
        await locator('Checks').getByText('Take a close-up of the mechanical damage at the bottom right corner of the door.', { exact: true }).waitFor();
        await locator('Checks').getByText('Photograph the downspout with a readable tape measure.', { exact: true }).waitFor();
        assert.doesNotMatch(await locator('Checks').innerText(), /No actionable follow-ups/);
        await locator('Notes').fill('Front elevation. No damage noted to the windows.');
        await locator('Checks').getByText('Record whether the downspout is painted.', { exact: true }).waitFor();
        assert.equal(await locator('Status').textContent(), '');
        assert.equal(focusedScans, 1);
        assert.match(await locator('Photos').innerText(), /Front elevation · Overview/);
        assert.match(await locator('Photos').innerText(), /Front elevation · Window · Close-up/);
        assert.deepEqual(await locator('Checks').locator('li').allTextContents(), [
            'Photograph the downspout with a readable tape measure.',
            'Record whether the downspout is painted.',
            'Record the downspout material (aluminum, plastic, or other).'
        ]);
        await locator('Notes').fill('Front elevation. Fallback test.');
        await locator('Checks').getByText('Photograph the downspout with a readable tape measure.', { exact: true }).waitFor();
        assert.equal(await locator('Checks').locator('li').count(), 3);
        await page.setViewportSize({ width: 320, height: 700 });
        const thumbnail = locator('Photos').getByRole('button', { name: 'Enlarge Front elevation · Overview' });
        const thumbnailWidth = await thumbnail.locator('img').evaluate(image => image.naturalWidth);
        await thumbnail.click();
        assert.equal(await locator('PhotoViewer').isVisible(), true);
        assert.equal(await locator('PhotoCaption').innerText(), 'Front elevation · Overview');
        await page.waitForFunction(width => document.getElementById('guidedFullPhoto').naturalWidth > width, thumbnailWidth);
        await locator('PhotoClose').click();
        assert.equal(await locator('PhotoViewer').isVisible(), false);
        await thumbnail.click();
        await page.keyboard.press('Escape');
        assert.equal(await locator('PhotoViewer').isVisible(), false);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        await locator('Next').click();
        assert.equal(await title(), 'Right elevation');
        await locator('OpenFollowups').click();
        await locator('FollowupList').getByText('Record whether the downspout is painted.', { exact: true }).waitFor();
        await locator('FollowupList').getByRole('button', { name: 'Front elevation' }).click();
        assert.equal(await title(), 'Front elevation');
        await locator('Next').click();
        await locator('UploadInput').setInputFiles({ name: 'bad.png', mimeType: 'image/png', buffer: Buffer.from('invalid image') });
        await locator('CaptureStatus').getByText('This file is not a supported image.', { exact: false }).waitFor();
        await locator('Mic').click();
        await locator('Next').click();
        assert.equal(await title(), 'Rear elevation');
        await locator('Back').click();
        assert.match(await locator('Notes').inputValue(), /3 inches/);
        await locator('Next').click();
        assert.equal(await title(), 'Rear elevation');
        await locator('Back').click();
        await locator('Back').click();
        assert.equal(await title(), 'Front elevation');
        await locator('Checks').getByText('Record whether the downspout is painted.', { exact: true }).waitFor();
        assert.equal(await locator('Status').textContent(), '');
        assert.equal(await locator('Checks').locator('li').count(), 3);

        await locator('Checks').getByRole('button', { name: 'Photograph the downspout with a readable tape measure.' }).click();
        await locator('CameraPanel').waitFor({ state: 'visible' });
        assert.equal(await locator('CameraTask').innerText(), 'Photograph the downspout with a readable tape measure.');
        await locator('Shutter').click();
        await locator('Photos').getByText('Front elevation · Downspout · Measurement', { exact: true }).waitFor();
        await locator('Done').click();
        await locator('Checks').getByText('Record whether the downspout is painted.').waitFor();
        assert.deepEqual(await locator('Checks').locator('li').allTextContents(), [
            'Record whether the downspout is painted.',
            'Record the downspout material (aluminum, plastic, or other).'
        ]);
        assert.match(await locator('Photos').innerText(), /Front elevation · 3-inch downspout · Measurement/);
        const previousNote = await locator('Notes').inputValue();
        const paintedPlasticNote = 'No hail damage mechanical damage to bottom right corner of metal door Downspout is plastic and painted';
        await locator('Notes').fill(paintedPlasticNote);
        await page.waitForFunction(note =>
            JSON.parse(InspectionStore.get().notes['guidedReview:front']?.signature || '[]')[4]?.includes(note), paintedPlasticNote);
        assert.doesNotMatch(await locator('Checks').innerText(), /downspout material|whether the downspout is painted/);
        await locator('Notes').fill(previousNote);
        await locator('Mic').click();
        rejectStageRequest = true;
        await locator('Mic').click();
        await waitFor('HTTP 503');
        assert.equal(await title(), 'Front elevation');
        rejectStageRequest = false;
        await locator('Retry').click();
        await waitFor('No follow-ups flagged');
        assert.equal(photoRequests, 3);
        await locator('Next').click();
        assert.equal(await title(), 'Right elevation');
        assert.equal(await locator('Photos').locator('li').count(), 0);
        await page.reload();
        assert.equal(await title(), 'Right elevation');
        await locator('UploadInput').setInputFiles(file('same-type.png'));
        await locator('CaptureStatus').getByText('1 photo saved', { exact: false }).waitFor();
        await locator('Notes').fill('White rectangular downspout on the right. No damage.');
        await locator('Checks').getByText('Photograph the downspout with a readable tape measure.', { exact: true }).waitFor();
        assert.equal(await locator('Checks').locator('li').count(), 1);
        await locator('Next').click();
        assert.equal(await title(), 'Rear elevation');
        await locator('UploadInput').setInputFiles(file('different-type.png'));
        await locator('CaptureStatus').getByText('1 photo saved', { exact: false }).waitFor();
        await locator('Notes').fill('Black round downspout on the rear.');
        const puncturePrompt = 'Take a close-up of the siding puncture left of the window.';
        await locator('Checks').getByText(puncturePrompt, { exact: true }).waitFor();
        await locator('UploadInput').setInputFiles(file('siding-puncture-closeup.png'));
        await locator('CaptureStatus').getByText('1 photo saved', { exact: false }).waitFor();
        await locator('Checks').getByText('Photograph the black round downspout with a tape.', { exact: true }).waitFor();
        assert.equal(damageComparisons, 1);
        assert.equal(await locator('Checks').getByText(puncturePrompt, { exact: true }).count(), 0);
        await locator('Back').click();
        await locator('Back').click();
        assert.equal(await locator('Photos').locator('li').count(), 3);
        assert.match(await locator('Notes').inputValue(), /3 inches/);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        await page.evaluate(() => InspectionStore.note('guidedStage', 'edge'));
        await page.reload();
        await locator('UploadInput').setInputFiles(file('drip-edge.png'));
        await locator('CaptureStatus').getByText('1 photo saved', { exact: false }).waitFor();
        await locator('Notes').fill('drip edge painted has felt underlayment single layer shingle');
        await locator('Checks').getByText('Take a gutter measurement photo (seen on Front elevation).').waitFor();
        assert.doesNotMatch(await locator('Checks').innerText(), /downspout/i);
        assert.match(await locator('Photos').innerText(), /Roof edge · Detail/);
        const gutterDeleteToken = await page.evaluate(() => {
            const [{ id }] = InspectionStore.get().notes['guidedReview:front'].gutterPhotos;
            return InspectionStore.deleteReviewItem('photos', id);
        });
        await locator('Checks').getByText('Photograph the full roof edge.').waitFor();
        assert.deepEqual(await locator('Checks').locator('li').allTextContents(), ['Photograph the full roof edge.']);
        await page.evaluate(token => InspectionStore.restoreReviewItem(token), gutterDeleteToken);
        await page.goto(new URL('inspection-review.html', page.url()).href);
        await page.locator('#reviewSummaryBody').getByText('The drip edge is painted. The roof has felt underlayment and a single layer of shingles.').waitFor();
        assert.match(await page.locator('#reviewSummaryBody').innerText(), /3 inches/);
        assert.match(await page.locator('#reviewContent').innerText(), /3 inches/);
        assert.match(await page.locator('#reviewContent').innerText(), /Front elevation · 3-inch downspout · Measurement/);
        assert.equal(await page.getByText('Backup / restore inspection', { exact: true }).count(), 0);
        await page.getByRole('button', { name: 'Text summary / claim notes' }).click();
        assert.equal(await page.locator('#claimNotesResearch').count(), 0);
        const zipReady = page.waitForEvent('download');
        await page.getByRole('button', { name: 'Download photos ZIP' }).click();
        const zip = await zipReady;
        assert.equal(zip.suggestedFilename(), 'APEX-labeled-photos.zip');
        const archive = await zip.path();
        execFileSync('unzip', ['-t', archive]);
        const zipNames = execFileSync('unzip', ['-Z1', archive], { encoding: 'utf8' });
        assert.match(zipNames, /Front elevation - 3-inch downspout - Measurement\.jpg/);
        const reportReady = page.waitForEvent('download');
        await page.getByRole('button', { name: 'Download report' }).click();
        const report = await reportReady;
        assert.equal(report.suggestedFilename(), 'APEX-inspection-report.html');
        const reportHtml = readFileSync(await report.path(), 'utf8');
        assert.match(reportHtml, /Front elevation · 3-inch downspout · Measurement/);
        assert.match(reportHtml, /data:image/);
        assert.match(reportHtml, /The drip edge is painted\. The roof has felt underlayment and a single layer of shingles\./);
        assert.doesNotMatch(reportHtml, /<script\b/);
        await page.evaluate(async png => {
            const data = `data:image/png;base64,${png}`;
            for (const id of ['guided-photo:roof-new', 'guided-photo:roof-old']) {
                await InspectionStore.recordPhoto('Roof overview', 'Roof photo', data, { id });
            }
            const id = 'guided-photo:roof-new';
            const record = InspectionStore.get();
            InspectionStore.labelGuidedPhotos(record.id, [{
                id, revision: record.photos[id].revision, label: 'Roof overview overview'
            }]);
            const saved = InspectionStore.get();
            saved.photos['guided-photo:roof-old'].guidedLabel = 'Roof overview overview';
            await InspectionStore.activateRestoredRecord(saved, [], JSON.stringify(InspectionStore.get()));
            InspectionStore.note('guidedStage', 'roof');
        }, png);
        await page.goto(new URL('inspection-workspace.html', page.url()).href);
        assert.deepEqual(await locator('Photos').locator('figcaption').allTextContents(), ['Roof overview', 'Roof overview']);
        await locator('Photos').getByRole('button', { name: 'Enlarge Roof overview' }).first().click();
        await locator('PhotoEdit').click();
        await locator('PhotoLabelInput').fill('Roof overview · Rear slope · Overview');
        await locator('PhotoLabelForm').getByRole('button', { name: 'Save label' }).click();
        assert.equal(await locator('PhotoCaption').innerText(), 'Roof overview · Rear slope · Overview');
        await locator('PhotoDelete').click();
        assert.equal(await locator('PhotoViewer').isVisible(), false);
        assert.equal(await locator('Photos').locator('li').count(), 1);
        await locator('PhotoUndo').click();
        assert.equal(await locator('Photos').locator('li').count(), 2);
        assert.equal(await locator('PhotoNotice').innerText(), 'Photo restored.');
        await page.goto(new URL('inspection-review.html', page.url()).href);
        assert.equal(await page.getByRole('heading', { level: 3, name: 'Roof overview', exact: true }).count(), 1);
        await page.evaluate(() => InspectionStore.note('guidedStage', 'misc'));
        await page.goto(new URL('inspection-workspace.html', page.url()).href);
        await locator('UploadInput').setInputFiles(file('door-overview.png'));
        await locator('CaptureStatus').getByText('1 photo saved', { exact: false }).waitFor();
        await locator('Notes').fill('No hail damage. There is a small dent at the lower-right corner of the door.');
        const doorReminder = locator('Checks').getByText('Take a close-up of the dent at the lower-right corner of the door.', { exact: true });
        await doorReminder.waitFor();
        await locator('UploadInput').setInputFiles(file('door-dent-detail.png'));
        await locator('CaptureStatus').getByText('1 photo saved', { exact: false }).waitFor();
        await waitFor('No follow-ups flagged');
        assert.equal(await doorReminder.count(), 0);
        await page.goto(`${baseURL}/inspection-workspace.html?stage=front`);
        await locator('Notes').fill('Mechanical damage to the bottom right corner of the metal door.');
        const damageAction = locator('Checks').getByRole('button', { name: 'Take a close-up of the mechanical damage at the bottom right corner of the door.' });
        await damageAction.click();
        await locator('CameraPanel').waitFor({ state: 'visible' });
        assert.equal(await damageAction.count(), 0);
        await locator('CameraTask').getByText('Take a close-up of the mechanical damage at the bottom right corner of the door.').waitFor();
        await locator('Done').click();
        await locator('CameraPanel').waitFor({ state: 'hidden' });
        assert.equal(await damageAction.count(), 0);
        await page.reload();
        await damageAction.click();
        await locator('CameraPanel').waitFor({ state: 'visible' });
        await locator('Shutter').click();
        const damageLabel = 'Front elevation · Door · Mechanical damage';
        await locator('Photos').getByRole('button', { name: 'Enlarge ' + damageLabel }).waitFor();
        await locator('Done').click();
        await page.goto(`${baseURL}/inspection-review.html`);
        assert.equal(await page.locator('.field-toolbar').count(), 0);
        await page.getByRole('heading', { level: 3, name: damageLabel, exact: true }).waitFor();
        await page.locator('#reviewContent').getByRole('button', { name: 'Edit note', exact: true }).first().click();
        await page.waitForURL(url => url.pathname.endsWith('/inspection-workspace.html') && url.searchParams.has('note'));
        await locator('NoteContext').getByText('Editing a saved observation.').waitFor();
        for (const [legacy, stage] of Object.entries({
            'elevation-photos.html?item=2': 'rear', 'roof-edge.html': 'edge', 'ridge-inspection.html': 'shingles',
            'brittle-test.html': 'shingles', 'roof-overview.html': 'roof', 'roof-accessories.html': 'accessories',
            'hail-test-square.html': 'hail', 'miscellaneous.html': 'misc', 'insured-interview.html': 'interview'
        })) {
            await page.goto(`${baseURL}/${legacy}`);
            await page.waitForURL(url => url.pathname.endsWith('/inspection-workspace.html') && url.searchParams.get('stage') === stage);
            await locator('Camera').waitFor();
            assert.equal(await page.locator('.field-toolbar').count(), 0);
        }
        assert.deepEqual(errors, []);
        console.log('Guided inspection capture, advisory checks, retry, resumption and reporting passed.');
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
