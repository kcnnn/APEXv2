const riskCheckVersion = 3;

export function currentRiskPhoto(record) {
    return Object.entries(record.photos || {}).reverse().find(([, photo]) =>
        photo.fieldCaptureShot === 'risk' && photo.storageStatus === 'saved');
}

export function riskPhotoReview(record, photo) {
    const check = record.notes?.['fieldPhotoReview:' + photo.revision];
    if (check?.subjectId === 'risk' && check.version === riskCheckVersion) return check;
}

export async function photoReviewImage(store, photo) {
    const original = await store.getPhoto(photo.id);
    if (!original) return photo.thumbnail;
    const image = new Image();
    image.src = original;
    await image.decode();
    const scale = Math.min(1, 1280 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', .9);
}

const riskIssues = [
    '', 'Photo appears blurry', 'Photo may show a different subject',
    'Risk photo needs a wider view of the insured property.',
    'Risk photo is too dark or overexposed.',
    'Risk photo is obstructed.'
];

let pendingRiskCheck;
export async function checkRiskPhoto(recordId) {
    const store = window.InspectionStore;
    const record = store.get();
    const entry = currentRiskPhoto(record);
    if (!entry || record.id !== recordId || !store.fieldCapturePreferences().ai ||
        !navigator.onLine || !window.isAPIKeyConfigured()) return;
    const [id, photo] = entry;
    const prior = riskPhotoReview(record, photo);
    if (prior && !prior.failed) return;
    if (pendingRiskCheck?.revision === photo.revision) return pendingRiskCheck.promise;

    const current = () => {
        const latest = store.get();
        const active = currentRiskPhoto(latest);
        return latest.id === recordId && store.fieldCapturePreferences().ai &&
            active?.[0] === id && active[1].revision === photo.revision;
    };
    const key = 'fieldPhotoReview:' + photo.revision;
    const job = { revision: photo.revision };
    pendingRiskCheck = job;
    job.promise = (async () => {
        try {
            const source = await photoReviewImage(store, { ...photo, id });
            if (!current() || !navigator.onLine) return;
            const { mediaType, base64Data } = window.parseDataUrl(source);
            const response = await window.sendOpenAIRequest({
                apiKey: window.getAPIKey(), signal: AbortSignal.timeout(30000),
                payload: {
                    model: 'gpt-4.1', max_tokens: 160,
                    system: 'Evaluate this Risk shot as an establishing photo of the insured property. It should show enough of the primary structure to recognize the property and document the overall view. A ground-only shot, tight crop of a wall or door, or photo of an unrelated object fails. Check for severe blur, darkness, blown highlights, or large obstructions when they prevent a usable overview. Do not infer address, damage, or coverage. Only flag a clear issue, and do not require every side to be visible. Return only JSON with issue equal to one of ' + JSON.stringify(riskIssues) + '. Use an empty string for an acceptable overview.',
                    messages: [{ role: 'user', content: [
                        { type: 'text', text: 'Expected subject: Risk' },
                        { type: 'image', source: { media_type: mediaType, data: base64Data } }
                    ] }]
                }
            });
            if (!response.ok) throw new Error('Risk photo review unavailable');
            const result = await response.json();
            const output = result.output?.flatMap(item => item.content || []).find(item => item.type === 'output_text');
            const { issue } = JSON.parse(output?.text || result.output_text);
            if (!riskIssues.includes(issue)) throw new Error('Unexpected Risk review result');
            if (current()) store.note(key, { issue, subjectId: 'risk', version: riskCheckVersion });
        } catch {
            if (current() && navigator.onLine) {
                try { store.note(key, { failed: true, subjectId: 'risk', version: riskCheckVersion }); }
                catch { /* The photo remains available for retry. */ }
            }
        } finally {
            if (pendingRiskCheck === job) pendingRiskCheck = undefined;
        }
    })();
    return job.promise;
}
