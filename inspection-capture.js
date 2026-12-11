import { preparePhoto } from './photo-import.js';
import { cameraPhotoWarning } from './inspection-photo-quality.js';

const store = window.InspectionStore;
const initial = store.get();
const recordId = initial.id;
const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(element => [element.id, element]));
const elevations = ['Front', 'Right', 'Rear', 'Left'].map(side => ({
    id: side.toLowerCase(), label: side + ' elevation', section: 'Elevations', elevationKey: side.toLowerCase()
}));
const slopes = ['North', 'East', 'South', 'West'].map(direction => ({
    id: direction.toLowerCase(), label: direction + ' slope', section: 'Roof overview'
}));
const softMetals = { id: 'soft-metals', label: 'Soft metals close-up', section: 'Accessories' };
const collateral = { id: 'collateral', label: 'Collateral damage', section: 'Miscellaneous' };
const ceilings = { id: 'ceilings', label: 'Interior ceilings', section: 'Miscellaneous' };
const testSquare = { id: 'test-square', label: 'Hail test square', section: 'Hail documentation' };
const plans = {
    hail: [...elevations, ...slopes, softMetals, collateral, testSquare, ceilings],
    wind: [...elevations, ...slopes, { id: 'wind-detail', label: 'Wind damage close-up', section: 'Shingles' }, collateral, ceilings],
    water: [ceilings, { id: 'interior-detail', label: 'Interior damage close-up', section: 'Miscellaneous' }, ...elevations],
    other: [...elevations, collateral, ceilings]
};

const lossNames = { hail: 'Hail', wind: 'Wind', water: 'Water', other: 'Other' };
const session = initial.notes.fieldCapture || { loss: '', active: '', taps: 0, ai: false };
const aiJobs = new Set();
const reviewRequested = new URLSearchParams(location.search).has('review');
let reviewShown = reviewRequested && !!plans[session.loss];
if (reviewRequested && !reviewShown) location.replace('inspection-review.html');
let stream;
let opening = false;
let saving = false;
let encoding = false;
let recognition;
let speechError = '';
let releaseRequested = false;
let fileTarget;
let retaking = false;

const items = () => plans[session.loss] || [];
const activeItem = () => items().find(item => item.id === session.active);
const photosFor = () => {
    const photos = new Map();
    for (const [id, photo] of Object.entries(store.get().photos)) {
        if (photo.fieldCaptureShot && photo.storageStatus === 'saved') {
            photos.set(photo.fieldCaptureShot, { ...photo, id });
        }
    }
    return photos;
};
const persist = () => {
    if (store.get().id !== recordId) throw new Error('The active claim changed. Reopen field capture.');
    store.note('fieldCapture', session);
};
function countTap() {
    session.taps++;
    try { persist(); }
    catch (error) { ui.captureStatus.textContent = error.message; }
}

function render() {
    const plan = items();
    const photos = photosFor();
    const captured = plan.filter(item => photos.has(item.id)).length;
    const progress = captured + ' of ' + plan.length + ' captured';
    ui.setup.hidden = !!plan.length;
    ui.capture.hidden = !plan.length || reviewShown;
    ui.review.hidden = !reviewShown;
    ui.progressText.textContent = ui.reviewProgress.textContent = progress;
    ui.progressBar.max = plan.length || 1;
    ui.progressBar.value = captured;
    ui.tapCount.textContent = session.taps + ' taps beyond the shutter';
    ui.aiReview.checked = session.ai;
    ui.captureTitle.textContent = plan.length ? lossNames[session.loss] + ' capture' : 'Field capture';
    ui.nextShot.textContent = activeItem() ? 'Next shot · ' + activeItem().label : 'Checklist captured';
    ui.cameraTarget.textContent = activeItem()?.label || '';
    ui.shutter.disabled = saving || encoding || !ui.preview.videoWidth || !activeItem();
    ui.closeCamera.disabled = saving || encoding;
    ui.addPhoto.disabled = opening || saving || encoding || !activeItem();
    ui.deviceCamera.disabled = ui.addPhoto.disabled;
    ui.reviewButton.disabled = opening || saving || encoding;
    ui.checklist.replaceChildren(...plan.map(item => {
        const li = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.shot = item.id;
        button.textContent = item.label;
        button.disabled = opening || saving || encoding;
        if (session.active === item.id) button.setAttribute('aria-current', 'step');
        if (photos.has(item.id)) {
            const status = document.createElement('span');
            status.textContent = 'Captured';
            button.append(status);
        }
        button.onclick = () => selectShot(item);
        li.append(button);
        return li;
    }));
    if (reviewShown) renderExceptions(photos);
}

function renderExceptions(photos) {
    const checks = store.get().notes;
    const exceptions = [];
    let unchecked = 0;
    for (const item of items()) {
        const photo = photos.get(item.id);
        const check = photo && checks['fieldPhotoReview:' + photo.revision];
        const label = photo?.guidedLabel || photo?.label;
        const issue = !photo ? 'Required shot missing'
            : !label?.trim() ? 'Photo needs a label'
            : photo.qualityWarning || (session.ai ? check?.issue : '');
        if (photo && (!check || check.failed)) unchecked++;
        if (issue) exceptions.push({ item, issue });
    }
    ui.exceptionCount.textContent = exceptions.length
        ? exceptions.length + (exceptions.length === 1 ? ' item needs attention' : ' items need attention')
        : 'No exceptions flagged';
    ui.exceptions.replaceChildren(...exceptions.map(({ item, issue }) => {
        const li = document.createElement('li');
        const button = document.createElement('button');
        const detail = document.createElement('small');
        button.type = 'button';
        button.textContent = item.label;
        detail.textContent = issue;
        button.append(detail);
        button.onclick = () => selectShot(item, true);
        li.append(button);
        return li;
    }));
    ui.reviewStatus.textContent = session.ai && unchecked
        ? aiJobs.size ? 'Photo checks are running.' : 'Some photo checks are unavailable. Check OpenAI settings and reopen review to retry.'
        : '';
}

function stopCamera() {
    stream?.getTracks().forEach(track => track.stop());
    stream = undefined;
    ui.preview.srcObject = null;
    ui.cameraPanel.hidden = true;
}

async function selectShot(item, fromReview = false) {
    if (opening || saving || encoding) return;
    reviewShown = false;
    retaking = fromReview;
    session.active = item.id;
    persist();
    ui.captureStatus.textContent = '';
    ui.deviceCamera.hidden = true;
    render();
    if (stream) {
        ui.shutter.focus();
        return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
        openPicker(ui.nativePhoto);
        return;
    }
    opening = true;
    render();
    try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' } } });
        ui.preview.srcObject = stream;
        ui.cameraPanel.hidden = false;
        ui.cameraPanel.scrollIntoView({ block: 'nearest' });
    } catch {
        ui.deviceCamera.hidden = false;
        ui.captureStatus.textContent = 'Live camera unavailable. Use the device camera or add a photo.';
    } finally {
        opening = false;
        render();
    }
}

function openPicker(input) {
    fileTarget = activeItem();
    if (fileTarget) input.click();
}

async function savePhoto(file, target, canvas) {
    if (saving || !target || !file) return;
    saving = true;
    render();
    let savedPhoto;
    let previous;
    try {
        const prepared = await preparePhoto(file);
        if (!canvas) {
            const image = new Image();
            image.src = prepared.dataUrl;
            await image.decode();
            canvas = document.createElement('canvas');
            canvas.width = 320;
            canvas.height = Math.max(1, Math.round(320 * image.naturalHeight / image.naturalWidth));
            canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
        }
        const qualityWarning = cameraPhotoWarning(canvas);
        if (store.get().id !== recordId) throw new Error('The active claim changed. Reopen field capture.');
        previous = photosFor().get(target.id);
        const id = 'field-photo:' + crypto.randomUUID();
        const saved = await store.recordPhoto(target.section, target.label, prepared.dataUrl, {
            id, fieldCaptureShot: target.id, elevationKey: target.elevationKey,
            qualityWarning, convertedFrom: prepared.convertedFrom
        });
        if (!saved) throw new Error('Photo could not be saved. Try again.');
        savedPhoto = { ...store.get().photos[id], id };
        if (previous) {
            try { store.deleteReviewItem('photos', previous.id); }
            catch { /* The newer saved photo still takes precedence. */ }
        }
        const plan = items();
        const photos = photosFor();
        const nextIndex = plan.findIndex(item => item.id === target.id) + 1;
        const next = [...plan.slice(nextIndex), ...plan.slice(0, nextIndex)].find(item => !photos.has(item.id));
        session.active = next?.id || '';
        persist();
        ui.captureStatus.textContent = '';
        if (retaking || !next) stopCamera();
        if (retaking) reviewShown = true;
        retaking = false;
        void checkPhoto(target, savedPhoto);
    } catch (error) {
        ui.captureStatus.textContent = error.message;
    } finally {
        saving = false;
        render();
    }
}

async function checkPhoto(item, photo, retry = false) {
    if (!session.ai || !window.isAPIKeyConfigured() || aiJobs.has(photo.revision)) return;
    const key = 'fieldPhotoReview:' + photo.revision;
    const prior = store.get().notes[key];
    if (prior && (!prior.failed || !retry)) return;
    aiJobs.add(photo.revision);
    try {
        const source = photo.thumbnail || await store.getPhoto(photo.id);
        if (!session.ai || store.get().id !== recordId) return;
        const { mediaType, base64Data } = window.parseDataUrl(source);
        const response = await window.sendOpenAIRequest({
            apiKey: window.getAPIKey(), signal: AbortSignal.timeout(30000),
            payload: {
                model: 'gpt-4.1', max_tokens: 120,
                system: 'Check an inspection photo for severe blur or a clear mismatch with the expected subject. Do not infer compass direction or diagnose damage. Return JSON with issue as either "", "Photo appears blurry", or "Photo may show a different subject". Flag only clear exceptions.',
                messages: [{ role: 'user', content: [
                    { type: 'text', text: 'Expected subject: ' + item.label },
                    { type: 'image', source: { media_type: mediaType, data: base64Data } }
                ] }]
            }
        });
        if (!response.ok) throw new Error('Photo review unavailable');
        const result = await response.json();
        const output = result.output?.flatMap(item => item.content || []).find(item => item.type === 'output_text');
        const { issue } = JSON.parse(output?.text || result.output_text);
        if (!['', 'Photo appears blurry', 'Photo may show a different subject'].includes(issue)) throw new Error('Unexpected review result');
        if (store.get().id === recordId) store.note(key, { issue });
    } catch {
        if (store.get().id === recordId) {
            try { store.note(key, { failed: true }); } catch { /* Review can be retried. */ }
        }
    } finally {
        aiJobs.delete(photo.revision);
        if (reviewShown) renderExceptions(photosFor());
    }
}

async function checkSavedPhotos(retry = false) {
    const photos = photosFor();
    for (const item of items()) {
        const photo = photos.get(item.id);
        if (photo) await checkPhoto(item, photo, retry);
    }
}

function showReview() {
    stopCamera();
    reviewShown = true;
    void checkSavedPhotos(true);
    render();
}

function saveVoiceNote(transcript, target) {
    if (store.get().id !== recordId) throw new Error('The active claim changed. Reopen field capture.');
    const slope = /\b(north|east|south|west)\s+slope\b/i.exec(transcript)?.[1].toLowerCase();
    const hitCount = /\b(\d+|zero|one|two|three|four|five|six|seven|eight|nine|ten)\s+hits?\s+per\s+(?:test\s+)?square\b/i.exec(transcript)?.[1];
    const words = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
    const hitsPerSquare = hitCount ? (/^\d+$/.test(hitCount) ? Number(hitCount) : words.indexOf(hitCount.toLowerCase())) : undefined;
    const item = slopes.find(candidate => candidate.id === slope) || target;
    store.saveObservation({
        section: item?.section || 'Miscellaneous',
        location: item?.label || '',
        details: transcript,
        dictated: true,
        ...(hitsPerSquare === undefined ? {} : { hitsPerSquare })
    }, { clearDraft: false });
}

function openingLoss(transcript) {
    const matches = new Set();
    const patterns = /\b(hail(?:storm)?|wind(?:storm)?|water|flood(?:ing)?|leak(?:ing)?|burst pipe|fire|smoke|theft|vandalism|other loss)\b/gi;
    for (const match of transcript.matchAll(patterns)) {
        const clause = transcript.slice(0, match.index).split(/[,.!?;]|\b(?:but|however|and)\b/i).at(-1);
        if (/\b(?:no|not|without|ruled out|denies)\b/i.test(clause)) continue;
        if (/^hail/i.test(match[0])) matches.add('hail');
        else if (/^wind/i.test(match[0])) matches.add('wind');
        else if (/^(?:water|flood|leak|burst)/i.test(match[0])) matches.add('water');
        else matches.add('other');
    }
    return matches.size === 1 ? [...matches][0] : '';
}

function saveOpeningNote(transcript, dictated = true) {
    const loss = openingLoss(transcript);
    const previous = dictated ? session.openingDraft : '';
    const details = previous ? previous + '\n' + transcript : transcript;
    if (!loss) {
        session.openingDraft = details;
        persist();
        ui.openingTranscript.textContent = details;
        ui.openingStatus.textContent = dictated
            ? 'Opening note saved. Say the primary loss type, for example, “The reported loss is hail.”'
            : 'Opening note saved. Add the primary loss type to the note.';
        return;
    }
    if (store.get().id !== recordId) throw new Error('The active claim changed. Reopen field capture.');
    store.saveObservation({
        id: 'field-capture-opening', section: 'Miscellaneous', location: 'Inspection opening',
        details, dictated, reportedLossType: lossNames[loss]
    }, { clearDraft: false });
    session.loss = loss;
    delete session.openingDraft;
    const photos = photosFor();
    session.active = items().find(item => !photos.has(item.id))?.id || '';
    persist();
    render();
    ui.captureTitle.setAttribute('tabindex', '-1');
    ui.captureTitle.focus();
}

const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
function startVoice(button, status, save, onUnavailable) {
    if (recognition || !SpeechRecognition) return;
    const speech = new SpeechRecognition();
    recognition = speech;
    releaseRequested = false;
    speechError = '';
    speech.lang = 'en-US';
    speech.continuous = true;
    let transcript = '';
    speech.onstart = () => {
        button.dataset.recording = '';
        status.textContent = 'Listening…';
        if (releaseRequested) speech.stop();
    };
    speech.onresult = event => {
        for (let i = event.resultIndex; i < event.results.length; i++) {
            if (event.results[i].isFinal) transcript += ' ' + event.results[i][0].transcript;
        }
    };
    speech.onerror = event => {
        if (event.error === 'no-speech') return;
        speechError = 'Dictation unavailable. Check microphone permission and try again.';
        onUnavailable?.();
    };
    speech.onend = () => {
        recognition = undefined;
        delete button.dataset.recording;
        status.textContent = speechError || 'No speech recorded. Hold the button while speaking.';
        if (transcript.trim()) {
            try { save(transcript.trim()); }
            catch (error) { status.textContent = error.message; }
        }
    };
    try { speech.start(); }
    catch {
        recognition = undefined;
        status.textContent = 'Unable to start dictation.';
        onUnavailable?.();
    }
}

function stopVoice() {
    if (!recognition || releaseRequested) return;
    releaseRequested = true;
    try { recognition.stop(); } catch { /* Startup may still be pending. */ }
}

function bindDictation(button, status, save, onUnavailable) {
    button.disabled = !SpeechRecognition;
    if (!SpeechRecognition) {
        status.textContent = 'Dictation is unavailable in this browser.';
        onUnavailable?.();
    }
    const start = () => {
        if (recognition) return;
        countTap();
        startVoice(button, status, save(), onUnavailable);
    };
    button.onpointerdown = event => {
        if (event.button !== 0) return;
        button.setPointerCapture(event.pointerId);
        start();
    };
    button.onpointerup = button.onpointercancel = button.onlostpointercapture = stopVoice;
    button.onkeydown = event => {
        if (event.key !== ' ' && event.key !== 'Enter') return;
        event.preventDefault();
        if (!event.repeat) start();
    };
    button.onkeyup = event => {
        if (event.key !== ' ' && event.key !== 'Enter') return;
        event.preventDefault();
        stopVoice();
    };
}

if (!activeItem()) session.active = items().find(item => !photosFor().has(item.id))?.id || '';
ui.claimAddress.textContent = initial.property?.address || '';
ui.openingTranscript.textContent = session.openingDraft || '';
const showOpeningFallback = () => {
    ui.openingFallback.hidden = false;
    if (!ui.openingText.value) ui.openingText.value = session.openingDraft || '';
};
bindDictation(ui.openingVoice, ui.openingStatus, () => saveOpeningNote, showOpeningFallback);
bindDictation(ui.voice, ui.voiceStatus, () => {
    const target = activeItem();
    return transcript => {
        saveVoiceNote(transcript, target);
        ui.voiceStatus.textContent = 'Voice note saved.';
    };
});
ui.openingFallback.onsubmit = event => {
    event.preventDefault();
    const transcript = ui.openingText.value.trim();
    if (!transcript) return;
    try { saveOpeningNote(transcript, false); }
    catch (error) { ui.openingStatus.textContent = error.message; }
};
ui.aiReview.onchange = () => {
    session.ai = ui.aiReview.checked;
    persist();
    void checkSavedPhotos(true);
    render();
};
ui.preview.onloadeddata = () => { ui.shutter.disabled = saving || encoding || !activeItem(); };
ui.shutter.onclick = () => {
    const target = activeItem();
    if (!target || !stream || !ui.preview.videoWidth || saving || encoding) return;
    const canvas = document.createElement('canvas');
    canvas.width = ui.preview.videoWidth;
    canvas.height = ui.preview.videoHeight;
    canvas.getContext('2d').drawImage(ui.preview, 0, 0);
    encoding = true;
    render();
    canvas.toBlob(blob => {
        encoding = false;
        if (blob) void savePhoto(blob, target, canvas);
        else {
            ui.captureStatus.textContent = 'Could not capture the photo. Try again.';
            render();
        }
    }, 'image/jpeg', .95);
};
ui.closeCamera.onclick = stopCamera;
ui.deviceCamera.onclick = () => openPicker(ui.nativePhoto);
ui.addPhoto.onclick = () => openPicker(ui.filePhoto);
for (const input of [ui.nativePhoto, ui.filePhoto]) {
    input.onchange = () => {
        const file = input.files[0];
        input.value = '';
        void savePhoto(file, fileTarget);
    };
}
ui.reviewButton.onclick = showReview;
ui.backButton.onclick = () => {
    reviewShown = false;
    render();
};
document.addEventListener('click', event => {
    const control = event.target.closest('button, input:not([type="file"]), summary, a');
    if (control && control !== ui.shutter && control !== ui.voice && control !== ui.openingVoice && event.isTrusted) countTap();
}, true);
window.addEventListener('pagehide', () => {
    stopCamera();
    stopVoice();
});

render();
void checkSavedPhotos(reviewShown);
