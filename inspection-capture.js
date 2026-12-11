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
const risk = { id: 'risk', label: 'Risk', section: 'Miscellaneous' };
const lossDetail = { id: 'loss-detail', label: 'Loss detail', section: 'Miscellaneous' };
const subjectsByLoss = {
    hail: [...elevations, ...slopes, softMetals, collateral, testSquare, ceilings],
    wind: [...elevations, ...slopes, { id: 'wind-detail', label: 'Wind damage close-up', section: 'Shingles' }, collateral, ceilings],
    water: [ceilings, { id: 'interior-detail', label: 'Interior damage close-up', section: 'Miscellaneous' }, ...elevations],
    other: [...elevations, collateral, ceilings]
};

const lossNames = { hail: 'Hail', wind: 'Wind', water: 'Water', other: 'Other' };
const session = initial.notes.fieldCapture || { loss: '', active: '', taps: 0, ai: false };
const aiJobs = new Set();
const reviewRequested = new URLSearchParams(location.search).has('review');
let reviewShown = reviewRequested && !!subjectsByLoss[session.loss];
if (reviewRequested && !reviewShown) location.replace('inspection-review.html');
let stream;
let opening = false;
let saving = false;
let encoding = false;
let recognition;
let speechError = '';
let releaseRequested = false;
let fileTarget;
let retakeId;

const items = () => session.loss ? [risk, lossDetail, ...(subjectsByLoss[session.loss] || [])] : [];
const activeItem = () => items().find(item => item.id === session.active) || lossDetail;
const savedPhotos = () => Object.entries(store.get().photos)
    .filter(([, photo]) => photo.fieldCaptureShot && photo.storageStatus === 'saved')
    .map(([id, photo]) => ({ ...photo, id }));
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
    const subjects = items();
    const photos = savedPhotos();
    const counts = new Map();
    for (const photo of photos) counts.set(photo.fieldCaptureShot, (counts.get(photo.fieldCaptureShot) || 0) + 1);
    const progress = photos.length + (photos.length === 1 ? ' photo captured' : ' photos captured');
    ui.setup.hidden = !!session.loss;
    ui.capture.hidden = !session.loss || reviewShown;
    ui.review.hidden = !reviewShown;
    ui.progressText.textContent = ui.reviewProgress.textContent = progress;
    ui.tapCount.textContent = session.taps + ' taps beyond the shutter';
    ui.aiReview.checked = session.ai;
    ui.captureTitle.textContent = session.loss ? lossNames[session.loss] + ' capture' : 'Field capture';
    ui.openCamera.hidden = !!stream;
    ui.openCamera.disabled = opening || saving;
    ui.cameraTarget.textContent = activeItem().label;
    ui.shutter.disabled = saving || encoding || !ui.preview.videoWidth || !activeItem();
    ui.closeCamera.disabled = saving || encoding;
    ui.addPhoto.disabled = opening || saving || encoding || !activeItem();
    ui.deviceCamera.disabled = ui.addPhoto.disabled;
    ui.reviewButton.disabled = opening || saving || encoding;
    ui.subjects.replaceChildren(...subjects.map(item => {
        const li = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.shot = item.id;
        button.textContent = item.label;
        button.disabled = opening || saving || encoding;
        button.setAttribute('aria-pressed', String(activeItem().id === item.id));
        const count = counts.get(item.id);
        if (count) {
            const status = document.createElement('span');
            status.textContent = count + (count === 1 ? ' photo' : ' photos');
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
    const retaken = new Set(photos.map(photo => photo.fieldCaptureRetakeOf));
    const counts = new Map();
    let unchecked = 0;
    for (const photo of photos) {
        const subject = photo.fieldCaptureShot;
        const number = (counts.get(subject) || 0) + 1;
        counts.set(subject, number);
        if (retaken.has(photo.id)) continue;
        const check = checks['fieldPhotoReview:' + photo.revision];
        const label = photo.guidedLabel || photo.label;
        const issue = !label?.trim() ? 'Photo needs a label' : photo.qualityWarning || (session.ai ? check?.issue : '');
        if (!check || check.failed) unchecked++;
        if (issue) exceptions.push({ photo, number, issue });
    }
    ui.exceptionCount.textContent = exceptions.length
        ? exceptions.length + (exceptions.length === 1 ? ' photo needs attention' : ' photos need attention')
        : photos.length ? 'No photo issues flagged' : 'No photos captured yet';
    ui.exceptions.replaceChildren(...exceptions.map(({ photo, number, issue }) => {
        const li = document.createElement('li');
        const button = document.createElement('button');
        const detail = document.createElement('small');
        const item = items().find(candidate => candidate.id === photo.fieldCaptureShot) || lossDetail;
        button.type = 'button';
        button.textContent = (photo.guidedLabel || photo.label || item.label) + ' · Photo ' + number;
        detail.textContent = issue;
        button.append(detail);
        button.onclick = () => selectShot(item, photo.id);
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
    ui.openCamera.hidden = false;
}

async function selectShot(item, photoId) {
    if (opening || saving || encoding) return;
    reviewShown = false;
    retakeId = photoId;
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
    const replaces = retakeId;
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
        const id = 'field-photo:' + crypto.randomUUID();
        const saved = await store.recordPhoto(target.section, target.label, prepared.dataUrl, {
            id, fieldCaptureShot: target.id, elevationKey: target.elevationKey,
            qualityWarning, convertedFrom: prepared.convertedFrom,
            ...(replaces ? { fieldCaptureRetakeOf: replaces } : {})
        });
        if (!saved) throw new Error('Photo could not be saved. Try again.');
        const savedPhoto = { ...store.get().photos[id], id };
        ui.captureStatus.textContent = '';
        if (replaces) {
            stopCamera();
            reviewShown = true;
        }
        retakeId = undefined;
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
        if (reviewShown) renderExceptions(savedPhotos());
    }
}

async function checkSavedPhotos(retry = false) {
    const photos = savedPhotos();
    const retaken = new Set(photos.map(photo => photo.fieldCaptureRetakeOf));
    for (const photo of photos) {
        if (retaken.has(photo.id)) continue;
        const item = items().find(candidate => candidate.id === photo.fieldCaptureShot) || lossDetail;
        await checkPhoto(item, photo, retry);
    }
}

function showReview() {
    retakeId = undefined;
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
    session.active = risk.id;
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
ui.openCamera.onclick = () => selectShot(activeItem(), retakeId);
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

// Older sessions may have opened capture on Loss detail before taking any photos.
if (session.loss && (!session.active || session.active === lossDetail.id) && !savedPhotos().length) {
    session.active = risk.id;
}
render();
void checkSavedPhotos(reviewShown);
