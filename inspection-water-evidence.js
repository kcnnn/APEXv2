const roomNames = ['Bathroom', 'Primary bathroom', 'Hall bathroom', 'Guest bathroom', 'Upstairs bathroom',
    'Downstairs bathroom', 'Kitchen', 'Laundry room', 'Living room', 'Bedroom'];

export const waterRooms = roomNames.map(label => ({
    id: 'water-' + label.toLowerCase().replaceAll(' ', '-'), label, section: 'Miscellaneous', waterRoom: true
}));

export function spokenWaterRooms(text) {
    const pattern = /\b(?:(?:primary|master|hall|guest|upstairs|downstairs)\s+)?(?:bathroom|bath room)\b|\b(?:kitchen|laundry room|living room|bedroom)\b/gi;
    const names = [...text.matchAll(pattern)].map(([name]) => name.toLowerCase()
        .replace(/\s+/g, ' ').replace('master ', 'primary ').replace('bath room', 'bathroom'));
    return waterRooms.filter(room => names.includes(room.label.toLowerCase()));
}

const tasks = [
    ['overview', 'Overview', 'Take a room overview showing the affected area in context.'],
    ['supply-line', 'Supply line', 'Photograph the reported leak source and its connection under the sink.'],
    ['moisture', 'Moisture meter reading', 'Use a moisture meter and photograph the readable display against the material tested.'],
    ['hinge', 'Cabinet hinge', 'Take a close-up of the cabinet hinge and how it mounts.'],
    ['drawer', 'Drawer construction', 'Take a close-up of the drawer box and slide.'],
    ['baseboard', 'Baseboard measurement', 'Photograph the baseboard profile with a readable tape measure.'],
    ['casing', 'Door casing measurement', 'If present, photograph the door casing profile with a readable tape measure.'],
    ['texture', 'Wall texture', 'Take a close-up showing the wall texture or smooth finish.']
].map(([key, label, text]) => ({ key, label, text }));

export const waterSubjects = [...tasks.map(task => task.label), 'Vanity', 'Cabinet', 'Floor', 'Wall', 'Ceiling', 'Sink'];
export const waterEvidenceKeys = [...tasks.map(task => task.key), 'cabinet-present', 'baseboard-present', 'casing-present', 'wall-present'];

export const waterPhotoInstructions = `For interior water-loss photos, set waterEvidence to an array of qualifying visible evidence tags. Use only the image to verify each tag. A note, filename, or requested photo is never proof. Rules:
overview: a wide room view giving context.
supply-line: the plumbing supply line or connection is clearly visible. Do not infer that it leaked.
moisture: a moisture meter display with a legible reading at the material being tested.
hinge: a close-up of the cabinet hinge and its mounting.
drawer: a close-up showing drawer construction or hardware such as the box, joints, or slide.
baseboard: a tape with readable markings positioned across the baseboard profile.
casing: a tape with readable markings positioned across the door casing profile.
texture: a sharp close-up showing wall texture or a visibly smooth wall finish.
cabinet-present, baseboard-present, casing-present, wall-present: return whenever the respective feature is identifiable, even in an overview. A sink alone does not establish cabinetry. Return an empty array if no tag applies.`;

const sourceMentioned = /\b(?:supply (?:line|hose)|shut[ -]?off valve|under[ -]?(?:the )?sink leak|leak(?:ing)? (?:under|beneath) (?:the )?sink)\b/i;

export function waterNarrationSubject(text) {
    if (/\b(?:overview|wide (?:shot|view)|overall (?:shot|view))\b/i.test(text)) return 'Overview';
    const descriptions = [
        [/\b(?:moisture meter|moisture reading)\b/i, 'Moisture meter reading'],
        [/\b(?:hinge|hinges)\b/i, 'Cabinet hinge'],
        [/\b(?:drawer|drawers|drawer slide)\b/i, 'Drawer construction'],
        [/\bbaseboards?\b.*\b(?:tape|measure|measurement)\b|\b(?:tape|measure|measurement)\b.*\bbaseboards?\b/i, 'Baseboard measurement'],
        [/\b(?:door )?casing\b.*\b(?:tape|measure|measurement)\b|\b(?:tape|measure|measurement)\b.*\bcasing\b/i, 'Door casing measurement'],
        [/\b(?:wall texture|texture of (?:the )?wall|smooth wall)\b/i, 'Wall texture'],
        [sourceMentioned, 'Supply line'],
        [/\bvanity\b/i, 'Vanity'], [/\bcabinet(?:s|ry)?\b/i, 'Cabinet'],
        [/\bfloor(?:ing)?\b/i, 'Floor'], [/\bwall\b/i, 'Wall'],
        [/\bceiling\b/i, 'Ceiling'], [/\bsink\b/i, 'Sink']
    ];
    return descriptions.find(([pattern]) => pattern.test(text))?.[1];
}

export function waterFollowups(room, photos, checks, context, reportedCause, awaitingReview, record) {
    if (!photos.length && !context && !reportedCause) return [];
    const verified = new Set(checks.filter(check => !check.issue && !check.failed)
        .flatMap(check => check.waterEvidence || []));
    // An overview is a framing label the adjuster can supply. Use the photo's own
    // evidence so an overview in another room or an unattached note cannot count.
    const savedOverview = photos.some(photo => {
        const check = record.notes['fieldPhotoReview:' + photo.revision];
        if (photo.qualityWarning || (check?.subjectId === room.id && check.issue)) return false;
        const labeled = [photo.label, photo.guidedLabel].some(label =>
            / · (?:room )?overview$/i.test(label || ''));
        const note = record.observations[photo.fieldCaptureNoteId];
        return labeled || (note?.fieldCaptureShot === room.id && waterNarrationSubject(note.details || '') === 'Overview');
    });
    const reported = pattern => context.split(/[.!?;\n]/).some(clause =>
        pattern.test(clause) && !/\b(?:no|without)\b.*$/i.test(clause.slice(0, clause.search(pattern))));
    const baseboardPresent = verified.has('baseboard-present') || verified.has('baseboard') || reported(/\bbaseboards?\b/i);
    const casingAbsent = /\b(?:no|without)\s+(?:any\s+)?(?:door casing|door trim|casing around the door)\b/i.test(context);
    const conditions = {
        overview: !savedOverview,
        'supply-line': sourceMentioned.test(reportedCause) || reported(sourceMentioned),
        moisture: true,
        hinge: verified.has('cabinet-present') || verified.has('drawer') || reported(/\b(?:vanity|cabinet(?:s|ry)?)\b/i),
        drawer: !/\b(?:no drawers?|without drawers?|doors only)\b/i.test(context) &&
            (verified.has('cabinet-present') || verified.has('hinge') || reported(/\b(?:vanity|cabinet(?:s|ry)?)\b/i)),
        baseboard: baseboardPresent,
        casing: verified.has('casing-present') ||
            (!casingAbsent && (baseboardPresent || reported(/\b(?:door casing|door trim)\b/i))),
        texture: verified.has('wall-present') || reported(/\b(?:wall|drywall|sheetrock)\b/i)
    };
    return tasks.filter(task => conditions[task.key] && !verified.has(task.key) &&
        !awaitingReview('water-' + task.key)).map(task => ({ ...task, item: room, kind: 'water-' + task.key }));
}
