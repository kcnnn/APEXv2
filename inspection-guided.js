import { preparePhoto } from './photo-import.js';

const stages = [
    ...['Front', 'Right', 'Rear', 'Left'].map(side => ({
        key: side.toLowerCase(), title: `${side} elevation`, section: 'Elevations', elevationKey: side.toLowerCase()
    })),
    ...[
        ['edge', 'Roof edge', 'Roof edge'],
        ['roof', 'Roof overview', 'Roof overview'],
        ['shingles', 'Shingles and ridge', 'Shingles'],
        ['accessories', 'Roof accessories', 'Accessories'],
        ['hail', 'Hail documentation', 'Hail documentation'],
        ['misc', 'Other observations', 'Miscellaneous'],
        ['interview', 'Insured interview', 'Interview']
    ].map(([key, title, section]) => ({ key, title, section }))
];

const store = window.InspectionStore;
const ui = Object.fromEntries(
    Array.from(document.querySelectorAll('[id^="guided"]'), element => [element.id.slice(6), element])
);
const recordId = store.get().id;
const setting = 'apex-guided-openai';
const photoReviews = new Map();
let index = Math.max(0, stages.findIndex(stage => stage.key === store.get().notes.guidedStage));
let importing = false;
const stageReviews = new Map();
let running;
let timer;
let recognition;
let microphoneActive = false;
let continueAfterDictation = false;
let dictationStopTimer;
let cameraStream;
let openingCamera = false;
let takingPhoto = false;
let cameraShots = 0;

const current = () => stages[index];
const noteId = stage => `guided-note:${stage.key}`;
const enabled = () => localStorage.getItem(setting) === 'enabled';
const usable = photo => !['saving', 'failed'].includes(photo.storageStatus);

function matches(stage, item) {
    if (item.section !== stage.section) return false;
    if (!stage.elevationKey) return true;
    if (item.elevationKey) return item.elevationKey === stage.elevationKey;
    return item.label?.toLowerCase() === stage.title.toLowerCase();
}

function evidence() {
    const stage = current();
    const record = store.get();
    const photos = Object.entries(record.photos).filter(([, photo]) => matches(stage, photo));
    const notes = Object.values(record.observations).filter(note => matches(stage, note) &&
        (note.details?.trim() || note.condition || note.quantity));
    const absences = Object.values(record.absences).filter(item => matches(stage, item));
    const transcript = [
        ...notes.map(window.InspectionField.narrative),
        ...absences.map(item => `${item.label}: ${item.note}`)
    ].join('\n');
    const signature = JSON.stringify([record.id, stage.key, photos.map(([id, photo]) => [
        id, photo.revision || photo.capturedAt, photo.storageStatus
    ]), transcript]);
    return { stage, photos, transcript, signature, record, hasInspectorNotes: notes.length > 0 };
}

function renderPhotos() {
    ui.Photos.replaceChildren(...evidence().photos.map(([id, photo], index) => {
        const item = document.createElement('li');
        const figure = document.createElement('figure');
        if (photo.thumbnail) {
            const image = document.createElement('img');
            image.src = photo.thumbnail;
            image.alt = '';
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'guided-thumbnail';
            button.dataset.photoId = id;
            button.setAttribute('aria-label', `Enlarge ${photo.guidedLabel || `photo ${index + 1}`}`);
            button.append(image);
            figure.append(button);
        }
        const caption = document.createElement('figcaption');
        caption.textContent = `${photo.guidedLabel || `Photo ${index + 1}`}${photo.storageStatus === 'failed' ? ' · save failed' : ''}`;
        figure.append(caption);
        item.append(figure);
        return item;
    }));
}

let viewedPhotoButton;
ui.Photos.addEventListener('click', async event => {
    const button = event.target.closest('button[data-photo-id]');
    const id = button?.dataset.photoId;
    const photo = store.get().photos[id];
    if (!photo?.thumbnail || ui.PhotoViewer.open) return;

    const label = photo.guidedLabel || photo.label;
    viewedPhotoButton = button;
    ui.PhotoCaption.textContent = label;
    ui.PhotoError.textContent = '';
    ui.FullPhoto.src = photo.thumbnail;
    ui.PhotoViewer.showModal();

    let original;
    try { original = await store.getPhoto(id); } catch { /* Keep the available thumbnail. */ }
    if (!ui.PhotoViewer.open || viewedPhotoButton !== button) return;
    if (original) ui.FullPhoto.src = original;
    else ui.PhotoCaption.textContent = `${label} · Thumbnail only`;
});

ui.PhotoClose.onclick = () => ui.PhotoViewer.close();
ui.PhotoDelete.onclick = () => {
    const id = viewedPhotoButton?.dataset.photoId;
    if (!id) return;
    try {
        ui.PhotoUndo.dataset.token = store.deleteReviewItem('photos', id);
        ui.PhotoUndo.hidden = false;
        ui.PhotoNotice.textContent = 'Photo deleted.';
        ui.PhotoViewer.close();
    } catch (error) {
        ui.PhotoError.textContent = error.message;
    }
};
ui.PhotoUndo.onclick = () => {
    try {
        store.restoreReviewItem(ui.PhotoUndo.dataset.token);
        delete ui.PhotoUndo.dataset.token;
        ui.PhotoUndo.hidden = true;
        ui.PhotoNotice.textContent = 'Photo restored.';
        ui.PhotoNotice.focus();
    } catch (error) {
        ui.PhotoNotice.textContent = error.message;
    }
};
ui.PhotoViewer.addEventListener('close', () => {
    ui.FullPhoto.removeAttribute('src');
    if (viewedPhotoButton && !viewedPhotoButton.isConnected) {
        const replacement = [...ui.Photos.querySelectorAll('button[data-photo-id]')]
            .find(button => button.dataset.photoId === viewedPhotoButton.dataset.photoId);
        (replacement || (ui.PhotoUndo.hidden ? ui.Title : ui.PhotoUndo)).focus();
    }
    viewedPhotoButton = undefined;
});

function show(message, checks = [], retry = false) {
    ui.Status.textContent = message;
    ui.Checks.replaceChildren(...checks.map(text => {
        const item = document.createElement('li');
        item.textContent = text;
        return item;
    }));
    ui.Retry.hidden = !retry;
    ui.Enable.hidden = !window.isAPIKeyConfigured() || enabled();
    ui.Setup.hidden = !!window.isAPIKeyConfigured();
    ui.Pause.hidden = !enabled();
}

function controls() {
    const cameraActive = openingCamera || !!cameraStream;
    const busy = importing || cameraActive || microphoneActive;
    ui.Back.disabled = index === 0 || busy;
    ui.Camera.disabled = ui.Upload.disabled = busy;
    ui.Mic.disabled = cameraActive || importing || !(window.SpeechRecognition || window.webkitSpeechRecognition);
    ui.Shutter.disabled = !ui.Preview.videoWidth || importing || takingPhoto;
    ui.Done.disabled = importing || takingPhoto;
}

function mount(focus = false) {
    const stage = current();
    ui.Progress.textContent = `Stage ${index + 1} of ${stages.length}`;
    ui.Title.textContent = stage.title;
    ui.Notes.value = store.get().observations[noteId(stage)]?.details || '';
    ui.CaptureStatus.textContent = ui.NavStatus.textContent = '';
    ui.MicStatus.textContent = (window.SpeechRecognition || window.webkitSpeechRecognition)
        ? '' : 'Dictation is unavailable in this browser. You can type in Stage notes.';
    ui.Next.textContent = index === stages.length - 1 ? 'Finish and review' : `Next · ${stages[index + 1].title}`;
    controls();
    renderPhotos();
    scheduleCheck();
    if (focus) ui.Title.focus();
}

function saveNotes(dictated = false) {
    const stage = current();
    const record = store.get();
    const id = noteId(stage);
    const existing = record.observations[id];
    if (record.id !== recordId || (!existing && !ui.Notes.value.trim())) return;
    if (existing?.details === ui.Notes.value && (!dictated || existing.dictated)) return;
    store.saveObservation({
        ...existing, id, section: stage.section, elevationKey: stage.elevationKey,
        location: stage.elevationKey ? '' : stage.title, details: ui.Notes.value, dictated: dictated || existing?.dictated
    }, { clearDraft: false });
}

async function capture(files) {
    if (!files.length || importing) return;
    const { stage, photos } = evidence();
    importing = true;
    controls();
    scheduleCheck();
    let count = 0;
    const errors = [];
    try {
        for (const file of files) {
            try {
                ui.CaptureStatus.textContent = `Saving photo ${count + errors.length + 1} of ${files.length}…`;
                const prepared = await preparePhoto(file, message => { ui.CaptureStatus.textContent = message; });
                if (store.get().id !== recordId) throw new Error('The active inspection changed. Reload this workspace.');
                const number = photos.length + count + 1;
                const label = `${stage.title} · Photo ${number}`;
                const saved = await store.recordPhoto(stage.section, label, prepared.dataUrl, {
                    id: `guided-photo:${crypto.randomUUID()}`,
                    elevationKey: stage.elevationKey, convertedFrom: prepared.convertedFrom
                });
                if (!saved) throw new Error('Photo could not be saved. Add it again.');
                count++;
            } catch (error) {
                errors.push(error.message);
            }
        }
    } finally {
        importing = false;
        ui.CaptureStatus.textContent = [
            count && `${count} ${count === 1 ? 'photo' : 'photos'} saved on this device.`,
            ...new Set(errors)
        ].filter(Boolean).join(' ');
        controls();
        scheduleCheck(0);
    }
    return count;
}

async function askOpenAI(system, content, signal) {
    const response = await sendOpenAIRequest({
        apiKey: window.getAPIKey(), signal,
        payload: {
            model: window.API_CONFIG.MODEL, max_tokens: 1800, system,
            messages: [{ role: 'user', content }]
        }
    });
    if (!response.ok) throw new Error(`OpenAI returned HTTP ${response.status}. Check your connection and API settings.`);
    const data = await response.json();
    if (data.status === 'incomplete') throw new Error('OpenAI returned an incomplete check.');
    const raw = getAITextContent(data).replace(/^```(?:json)?\s*|\s*```$/gi, '');
    return JSON.parse(raw);
}

const shingleInspectionGuidance = 'A shingle intentionally lifted to inspect its underside, check whether a ridge cap was field-cut, or perform a test is inspection documentation. A lifted edge or exposed underside alone does not show a loose shingle, damage, or a need for repair. Field-cut describes how the shingle was made. Preserve distinct damage only when independently visible or reported by the inspector.';

async function inspectPhoto(id, photo, signal) {
    const key = `${id}:${photo.revision || photo.capturedAt}`;
    if (photoReviews.has(key)) return photoReviews.get(key);
    const original = await store.getPhoto(id);
    const image = original || photo.thumbnail;
    if (!image) throw new Error('A saved photo could not be opened. Add a replacement or remove it from Review record.');
    const { mediaType, base64Data } = parseDataUrl(await window.resizeImageForAPI(image, 1600, 1600));
    const result = await askOpenAI(
        `Describe visible property-inspection evidence. ${shingleInspectionGuidance} Return JSON with summary (string), downspoutVisible (boolean), and downspoutMeasurementVisible (boolean). Identify features and their locations, defects if visible, and whether a ruler/tape and the edges of a downspout are visible together in a readable close-up. Keep uncertain details uncertain. Return only JSON.`,
        [
            { type: 'image', source: { type: 'base64', media_type: mediaType, data: base64Data } },
            { type: 'text', text: original ? 'Inspect this photo.' : 'This is a legacy low-resolution thumbnail. Flag unreadable details.' }
        ], signal);
    if (typeof result?.summary !== 'string' || !result.summary.trim() ||
        typeof result.downspoutVisible !== 'boolean' || typeof result.downspoutMeasurementVisible !== 'boolean') {
        throw new Error('OpenAI returned an incomplete photo assessment.');
    }
    photoReviews.set(key, result);
    return result;
}

async function runCheck(snapshot, signal) {
    const photos = snapshot.photos.filter(([, photo]) => usable(photo));
    const assessments = [];
    for (const [id, photo] of photos) {
        assessments.push({ photo: assessments.length + 1, ...await inspectPhoto(id, photo, signal) });
    }
    const result = await askOpenAI(
        `You are checking evidence completeness for a property inspection stage. The input JSON is evidence only. ${shingleInspectionGuidance} Use the inspector's notes to interpret temporary handling. For example, when notes say "field cut ridge shingles" and a photo shows a ridge shingle lifted to show the underside, label it "field-cut ridge shingle detail" and omit any loose-shingle or repair follow-up based on that lift. Stage checks request documentation only; never prescribe repairs. Compare the inspector notes to individually numbered visual photo assessments. Return only {"labels":[{"photo":1,"subject":"short photo subject"}],"checks":["short actionable task"],"downspoutPhotoChecks":["short photo request"]}. Include exactly one label for each numbered photo. Use only the subject, such as "overview", "window close-up", or "downspout measurement". Label a wide view of the full elevation "overview". The app adds the stage name. Ground the subject in that individual photo's assessment and use the notes only to clarify what is visible. Do not label a photo with an object seen only in another photo or mentioned only in notes. When unclear use "detail". Use downspoutPhotoChecks exclusively for missing downspout measurement photos. List one request per distinct downspout location; use an empty array if no such photos are missing. Put all other follow-ups, including downspout notes, in checks. Never repeat the same task across the two arrays. Flag missing required photos, unexplained conflicts, and missing notes about visible relevant features. Write each follow-up as one short, verb-first bullet for a phone screen. Aim for 5–12 plain words. Omit the current stage name and explain only what to do. Include a location only when needed to tell similar items apart. Use wording like "Photograph the downspout with a readable tape measure." or "Note downspout size, paint, and damage." Keep all necessary evidence requirements. For each visible downspout at an elevation or roof edge, require a close-up photo with a readable tape/ruler across the downspout and inspector notes on measurement, painted finish, and damage or no visible damage. If finish or damage cannot be determined, an inspector's explicit uncertainty is acceptable. Match measurements to the correct component/location and never treat a note alone as photographic measurement evidence. For interview and other observations, accept a note without photos if no photographic evidence is called for. Accept an explicit applicable absence or access limitation and never ask the inspector to enter an unsafe area. Do not decide coverage, causation, or claim outcome.`,
        [{ type: 'text', text: JSON.stringify({
            stage: snapshot.stage.title, notes: snapshot.transcript, photos: assessments
        }) }], signal);
    const isCheckList = list => Array.isArray(list) && list.every(check => typeof check === 'string' && check.trim());
    if (!isCheckList(result?.checks) || !isCheckList(result.downspoutPhotoChecks)) {
        throw new Error('OpenAI returned an incomplete stage check.');
    }
    const downspout = assessments.some(photo => photo.downspoutVisible);
    const measurement = assessments.some(photo => photo.downspoutMeasurementVisible);
    const photoChecks = [...result.downspoutPhotoChecks];
    const checks = [...result.checks];
    if ((snapshot.stage.elevationKey || snapshot.stage.key === 'edge') && downspout) {
        if (!measurement && !photoChecks.length) {
            photoChecks.push('Take a downspout close-up with a readable tape measure.');
        }
        if (!snapshot.hasInspectorNotes) {
            checks.push('Note downspout size, paint, and damage.');
        }
    }
    const subjects = new Map();
    if (!Array.isArray(result.labels)) throw new Error('OpenAI did not return photo labels. Retry the stage check.');
    for (const entry of result.labels) {
        if (!Number.isInteger(entry?.photo) || entry.photo < 1 || entry.photo > photos.length ||
            subjects.has(entry.photo) || typeof entry.subject !== 'string' || !entry.subject.trim()) {
            throw new Error('OpenAI returned incomplete photo labels. Retry the stage check.');
        }
        subjects.set(entry.photo, entry.subject.trim().replace(/\s+/g, ' ').slice(0, 80));
    }
    if (subjects.size !== photos.length) throw new Error('OpenAI missed a photo label. Retry the stage check.');
    const labels = photos.map(([id, photo], index) => ({
        id, revision: photo.revision, label: `${snapshot.stage.title} ${subjects.get(index + 1)}`
    }));
    return { checks: [...new Set([...photoChecks, ...checks])], labels };
}

function scheduleCheck(delay = 1000) {
    clearTimeout(timer);
    const snapshot = evidence();
    if (running?.signature !== snapshot.signature || importing || microphoneActive || cameraStream || openingCamera) {
        running?.controller.abort();
        running = undefined;
    }
    if (importing || microphoneActive || cameraStream || openingCamera || store.isSaving()) {
        show('Checks resume when you finish capturing.');
    } else if (!window.isAPIKeyConfigured()) {
        show('Set up OpenAI to check this stage.');
    } else if (!enabled()) {
        show('AI checks send stage photos and notes to OpenAI.');
    } else if (!snapshot.transcript.trim()) {
        show('Take photos, then dictate or type your notes.');
    } else if (stageReviews.get(snapshot.stage.key)?.signature === snapshot.signature) {
        displayReview(stageReviews.get(snapshot.stage.key));
    } else if (!running) {
        show('Labeling photos and checking for gaps…');
        timer = setTimeout(() => void check(), delay);
    }
}

function displayReview(review) {
    if (review.error) show(review.error, [], true);
    else if (review.checks.length) show('', review.checks);
    else show('No follow-ups flagged.');
}

async function check() {
    clearTimeout(timer);
    const snapshot = evidence();
    if (!enabled() || !window.isAPIKeyConfigured() || importing || microphoneActive || cameraStream || openingCamera || store.isSaving() || !snapshot.transcript.trim()) return;
    if (running?.signature === snapshot.signature) return running.promise;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 120000);
    const job = { signature: snapshot.signature, controller };
    running = job;
    show('Labeling photos and checking for gaps…');
    job.promise = (async () => {
        let result;
        try {
            result = { signature: job.signature, ...await runCheck(snapshot, controller.signal) };
        } catch (error) {
            result = { signature: job.signature, error: controller.signal.aborted
                ? 'The stage check timed out. Retry when you have a connection.'
                : error instanceof SyntaxError ? 'OpenAI returned an unreadable check. Retry the stage check.' : error.message };
        } finally {
            clearTimeout(timeout);
        }
        if (running !== job) return;
        running = undefined;
        if (evidence().signature !== job.signature || microphoneActive || importing) return;
        stageReviews.set(snapshot.stage.key, result);
        if (result.labels) {
            try { store.labelGuidedPhotos(snapshot.record.id, result.labels); }
            catch {
                result = { signature: job.signature, error: 'Photo labels could not be saved. Retry the stage check.' };
                stageReviews.set(snapshot.stage.key, result);
            }
        }
        displayReview(result);
        return result;
    })();
    return job.promise;
}

function goTo(destination) {
    store.note('guidedStage', stages[destination].key);
    index = destination;
    mount(true);
}

ui.Camera.onclick = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
        ui.NativeCamera.hidden = false;
        ui.CaptureStatus.textContent = 'Live camera is unavailable. Use the device camera or add photos.';
        return;
    }
    openingCamera = true;
    ui.NativeCamera.hidden = true;
    controls();
    scheduleCheck();
    try {
        cameraStream = await navigator.mediaDevices.getUserMedia({
            audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }
        });
        ui.Preview.srcObject = cameraStream;
        ui.CameraPanel.hidden = false;
        cameraShots = 0;
        ui.CaptureStatus.textContent = '';
        ui.Done.focus();
    } catch {
        ui.NativeCamera.hidden = false;
        ui.CaptureStatus.textContent = 'Could not open the live camera. Allow camera access, use the device camera, or add photos.';
    } finally {
        openingCamera = false;
        controls();
        scheduleCheck(0);
    }
};
ui.NativeCamera.onclick = () => ui.CameraInput.click();
ui.Preview.onloadeddata = controls;
ui.Shutter.onclick = async () => {
    if (!cameraStream || takingPhoto || !ui.Preview.videoWidth) return;
    takingPhoto = true;
    controls();
    try {
        const canvas = document.createElement('canvas');
        canvas.width = ui.Preview.videoWidth;
        canvas.height = ui.Preview.videoHeight;
        canvas.getContext('2d').drawImage(ui.Preview, 0, 0);
        const photo = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.95));
        if (!photo) throw new Error('Photo capture failed. Try taking it again.');
        if (await capture([photo])) {
            cameraShots++;
            ui.CaptureStatus.textContent = `${cameraShots} ${cameraShots === 1 ? 'photo' : 'photos'} taken and saved.`;
        }
    } catch (error) {
        ui.CaptureStatus.textContent = error.message;
    } finally {
        takingPhoto = false;
        controls();
        ui.Shutter.focus();
    }
};
function closeCamera() {
    cameraStream?.getTracks().forEach(track => track.stop());
    cameraStream = undefined;
    ui.Preview.srcObject = null;
    ui.CameraPanel.hidden = true;
}
ui.Done.onclick = () => {
    closeCamera();
    controls();
    scheduleCheck(0);
    (ui.Mic.disabled ? ui.Notes : ui.Mic).focus();
};
window.addEventListener('pagehide', closeCamera);
ui.Upload.onclick = () => ui.UploadInput.click();
for (const input of [ui.CameraInput, ui.UploadInput]) {
    input.onchange = () => {
        const files = [...input.files];
        input.value = '';
        void capture(files);
    };
}
ui.Notes.oninput = () => {
    try { saveNotes(); } catch { /* The shared store reports write failures. */ }
    scheduleCheck();
};
ui.Enable.onclick = () => {
    localStorage.setItem(setting, 'enabled');
    scheduleCheck(0);
};
ui.Pause.onclick = () => {
    localStorage.removeItem(setting);
    running?.controller.abort();
    running = undefined;
    stageReviews.clear();
    scheduleCheck();
};
ui.Retry.onclick = () => void check();
ui.Back.onclick = () => goTo(index - 1);
function advance() {
    if (store.get().id !== recordId) {
        ui.NavStatus.textContent = 'The inspection changed. Reload this workspace.';
        return;
    }
    try {
        saveNotes();
        if (index === stages.length - 1) location.href = 'inspection-review.html';
        else goTo(index + 1);
    } catch {
        ui.NavStatus.textContent = 'Couldn’t save your progress. Try again.';
    }
}

ui.Next.onclick = () => {
    if (importing || takingPhoto || store.isSaving()) {
        ui.NavStatus.textContent = 'Photos are saving. Tap Next when they finish.';
        return;
    }
    if (openingCamera) {
        ui.NavStatus.textContent = 'Finish the camera permission prompt, then tap Next.';
        return;
    }
    if (cameraStream) {
        closeCamera();
        controls();
    }
    if (recognition) {
        if (continueAfterDictation) return;
        continueAfterDictation = true;
        ui.NavStatus.textContent = 'Finishing dictation…';
        const session = recognition;
        dictationStopTimer = setTimeout(() => {
            finishDictation(session);
            session.abort?.();
        }, 2500);
        try { session.stop(); } catch { finishDictation(session); }
        return;
    }
    advance();
};

function finishDictation(session) {
    if (recognition !== session) return;
    clearTimeout(dictationStopTimer);
    recognition = undefined;
    microphoneActive = false;
    ui.Mic.textContent = 'Dictate notes';
    ui.Mic.setAttribute('aria-pressed', 'false');
    if (ui.MicStatus.textContent === 'Listening…') ui.MicStatus.textContent = 'Dictation ended.';
    controls();
    if (continueAfterDictation) {
        continueAfterDictation = false;
        advance();
    }
    scheduleCheck(0);
}

ui.Mic.onclick = () => {
    if (recognition) {
        recognition.stop();
        return;
    }
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const session = new SpeechRecognition();
    recognition = session;
    session.continuous = true;
    session.lang = navigator.language || 'en-US';
    session.onresult = event => {
        if (recognition !== session || store.get().id !== recordId) return;
        const words = Array.from(event.results).slice(event.resultIndex)
            .filter(result => result.isFinal).map(result => result[0].transcript.trim()).filter(Boolean);
        if (!words.length) return;
        ui.Notes.value = [ui.Notes.value.trim(), ...words].filter(Boolean).join(' ').slice(0, ui.Notes.maxLength);
        try { saveNotes(true); } catch { /* The shared store reports write failures. */ }
    };
    session.onerror = () => {
        if (recognition !== session) return;
        ui.MicStatus.textContent = 'Dictation was interrupted. Try the microphone again or type in Stage notes.';
    };
    session.onend = () => finishDictation(session);
    try {
        session.start();
        microphoneActive = true;
        ui.Mic.textContent = 'Stop dictation';
        ui.Mic.setAttribute('aria-pressed', 'true');
        ui.MicStatus.textContent = 'Listening…';
        controls();
        scheduleCheck();
    } catch {
        session.onerror();
        session.onend();
    }
};

window.addEventListener('inspection-record-changed', () => {
    renderPhotos();
    scheduleCheck();
});
window.addEventListener('storage', () => {
    if (store.get().id !== recordId) {
        location.reload();
        return;
    }
    renderPhotos();
    scheduleCheck();
});
mount();
