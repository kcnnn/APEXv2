const roomNames = ['Bathroom', 'Primary bathroom', 'Hall bathroom', 'Guest bathroom', 'Upstairs bathroom',
    'Downstairs bathroom', 'Kitchen', 'Laundry room', 'Living room', 'Bedroom', 'Hallway', 'Dining room',
    'Family room', 'Office', 'Garage', 'Basement', 'Utility room', 'Attic', 'Foyer'];

export const waterRooms = roomNames.map(label => ({
    id: 'water-' + label.toLowerCase().replaceAll(' ', '-'), label, section: 'Miscellaneous', waterRoom: true
}));

export function spokenWaterRoomNames(text) {
    const numbers = { one: 1, two: 2, three: 3, four: 4, five: 5 };
    const pattern = /\b(?:(?:primary|master|hall|guest|upstairs|downstairs|(?:daughter|son|child|kid)s?|[\p{L}][\p{L}-]*['’]s)\s+)?(?:bath\s?room|kitchen|laundry room|living room|bedroom|hallway|dining room|family room|office|garage(?! door)|basement|utility room|attic|foyer)\b(?:\s+(?:number\s+)?(?:\d+|one|two|three|four|five)\b)?/giu;
    return [...text.matchAll(pattern)].filter(match =>
        !/\b(?:not|rather than|beside|next to|across from|looking into|outside of)\s+(?:the\s+)?$/i.test(text.slice(0, match.index)))
        .map(([name]) => name.replace(/\s+(?:number\s+)?(\d+|one|two|three|four|five)$/i, (_, n) =>
            ' ' + (numbers[n.toLowerCase()] || n)));
}

const tasks = [
    ['overview', 'Overview', 'Take a room overview showing the affected area in context.'],
    ['supply-line', 'Supply line', 'Photograph the reported leak source and its connection under the sink.'],
    ['moisture', 'Moisture meter reading', 'Use a moisture meter and photograph the readable display against the material tested.'],
    ['hinge', 'Cabinet hinge', 'Take a close-up of the cabinet hinge and how it mounts.'],
    ['drawer', 'Drawer construction', 'Take a close-up of the drawer box and slide.'],
    ['baseboard', 'Baseboard measurement', 'Photograph the baseboard profile with a readable tape measure.'],
    ['casing', 'Door casing measurement', 'If present, photograph the door casing profile with a readable tape measure.'],
    ['texture', 'Wall texture', 'Take a close-up of the drywall texture or smooth finish.']
].map(([key, label, text]) => ({ key, label, text }));

export const waterEvidenceLabel = key => tasks.find(task => task.key === key)?.label;
export const manualWaterChecks = {
    moisture: 'Readable moisture meter display',
    baseboard: 'Baseboard with a readable tape measure',
    casing: 'Door casing with a readable tape measure'
};
export const waterTrimKeys = ['baseboard', 'casing'];
export const waterEvidenceForSubject = subject => tasks.find(task => task.label === subject)?.key;
export const waterVisualPresence = {
    Baseboard: 'baseboard-present', 'Door casing': 'casing-present',
    Cabinet: 'cabinet-present', 'Storage cabinet': 'cabinet-present', Vanity: 'cabinet-present', Wall: 'wall-present'
};
const unverifiedMeasurementSubjects = {
    'Baseboard measurement': 'Baseboard', 'Door casing measurement': 'Door casing',
    'Moisture meter reading': 'Moisture meter'
};
export function waterVisibleSubject(subject, evidence) {
    return Object.hasOwn(unverifiedMeasurementSubjects, subject) && !evidence.has(waterEvidenceForSubject(subject))
        ? unverifiedMeasurementSubjects[subject] : subject;
}

export const waterFixtureSubjects = ['Sink', 'Vanity', 'Cabinet', 'Storage cabinet', 'Toilet', 'Tub', 'Shower', 'Floor', 'Floor carpeting', 'Wall', 'Ceiling',
    'Baseboard', 'Door casing'];
export const waterSubjects = [...tasks.map(task => task.label), ...waterFixtureSubjects, 'Moisture meter'];
export const waterPhotoAreas = ['', 'Under-sink cabinet', 'Separate cabinet'];

export function waterNarrationArea(text) {
    if (/\b(?:under|beneath) (?:the )?sink\b/i.test(text) && /\b(?:cabinet|vanity)\b/i.test(text)) return 'Under-sink cabinet';
    if (/\b(?:(?:linen|medicine|storage|wall(?:-mounted)?|separate|standalone|freestanding) (?:cabinet|cupboard)|(?:cabinet|cupboard) (?:over|above) the toilet|(?:cabinet|cupboard) without a sink)\b/i.test(text)) {
        return 'Separate cabinet';
    }
    return '';
}

const detailLabels = {
    'Moisture meter reading': ['Moisture meter'],
    'Cabinet hinge': ['Cabinet', 'Hinge'],
    'Drawer construction': ['Cabinet', 'Drawer construction'],
    'Wall texture': ['Drywall', 'Texture']
};

export function waterRoomPhotoLabel(room, subject, area) {
    const bathroom = /\bbathroom\b/i.test(room.label);
    const underSink = area === 'Under-sink cabinet' && subject !== 'Wall texture';
    const cabinet = bathroom ? (area === 'Separate cabinet' || subject === 'Storage cabinet' ? 'Storage cabinet' : 'Vanity') : 'Cabinet';
    const location = underSink ? [cabinet, 'Under sink'] : [];
    const detail = (Object.hasOwn(detailLabels, subject) ? detailLabels[subject] : [subject])
        .map(part => part === 'Cabinet' ? cabinet : part)
        .filter(part => part && !location.includes(part));
    return [room.label, ...location, ...detail].join(' · ');
}

export const waterEvidenceKeys = [...tasks.map(task => task.key), 'cabinet-present', 'baseboard-present', 'casing-present', 'wall-present'];

export const waterPhotoInstructions = `For interior photos, set waterEvidence to an array of qualifying visible evidence tags. Use only the image to verify each tag. A note, filename, or requested photo is never proof. Rules:
overview: a wide room view showing the layout of the room and the relationship between multiple fixtures, walls, or openings. A shot centered on a sink basin and faucet is a Sink detail, even if the countertop, mirror, or cabinet appears around it. A single cabinet, toilet, doorway, plumbing connection or trim detail is also a component shot. For component shots use view Detail or Close-up and give the dominant visible subject. A context shot showing the floor together with doors and walls is a room overview even when the floor occupies most of the frame. For a photo specifically framed to document the floor itself, use Floor carpeting when installed carpet is clearly visible, or Floor otherwise. A loose rug is not installed carpet. Set waterFraming to "room-context" for an overview, "detail" for an isolated subject, or "" if unclear.
supply-line: the plumbing supply line or connection is clearly visible. Do not infer that it leaked.
moisture: a moisture meter display with a legible reading. A tight crop of the meter is acceptable. Do not require that the probe contact is visible in the same frame.
hinge: a close-up of the cabinet hinge and its mounting.
drawer: a close-up showing drawer construction or hardware such as the box, joints, or slide.
baseboard: readable tape markings aligned with identifiable baseboard trim. A close-up can show just the trim and scale.
casing: readable tape markings aligned with identifiable trim around a door opening. A close-up can show just the trim and scale.
wall-present: include when any part of an interior wall, drywall or sheetrock is identifiable, even behind fixtures in a wide shot. Do not require damage.
texture: only a sharp close-up showing surface texture or a visibly smooth wall finish. Use subject "Wall texture" and framing "detail". A wall in an overview qualifies for wall-present only.
cabinet-present, baseboard-present, casing-present, wall-present: return whenever the respective feature is identifiable, even in an overview. A sink alone does not establish cabinetry. When the intended shot is baseboard, casing, or moisture, inspect the relevant tool and trim or display closely. Never require an exact dimension or copy a number from the notes. Report a verified measurement or readable meter both as a subject and with its evidence tag. Use a general subject or leave it blank if the evidence is insufficient. Check for every type of evidence visible in the photo, even if no capture purpose or related note is provided. Use the expected subject, provisional label, and notes to understand the intended shot. Flag a different subject only when the image clearly contradicts a specific intended shot, and still return the visible subject when identifiable. A provisional Overview caption by itself does not establish an intended room-wide shot. In a bathroom, label a cabinet with a countertop and sink as Vanity. If the photo shows the plumbing compartment beneath that sink, set waterArea to "Under-sink cabinet". For clearly separate cabinetry without a sink, use Storage cabinet and set waterArea to "Separate cabinet" when it applies, including on hinge or drawer detail shots. Keep under-sink cabinetry outside bathrooms labeled Cabinet. A sink basin and faucet as the dominant subject is still Sink. Use an empty waterArea when the compartment or separate cabinet is uncertain. Return an empty array for waterEvidence if no tag applies.`;

const sourceMentioned = /\b(?:supply (?:line|hose)|shut[ -]?off valve|under[ -]?(?:the )?sink leak|leak(?:ing)? (?:under|beneath) (?:the )?sink)\b/i;

export function waterNarrationSubject(text) {
    if (/\b(?:overview|wide (?:shot|view)|overall (?:shot|view))\b/i.test(text)) return 'Overview';
    const descriptions = [
        [/\b(?:moisture meter|moisture reading)\b/i, 'Moisture meter reading'],
        [/\b(?:hinge|hinges)\b/i, 'Cabinet hinge'],
        [/\b(?:drawer|drawers|drawer slide)\b/i, 'Drawer construction'],
        [/\bbaseboards?\b.*\b(?:tape|measure|measurement)\b|\b(?:tape|measure|measurement)\b.*\bbaseboards?\b/i, 'Baseboard measurement'],
        [/\b(?:door )?casing\b.*\b(?:tape|measure|measurement)\b|\b(?:tape|measure|measurement)\b.*\bcasing\b/i, 'Door casing measurement'],
        [/\b(?:(?:wall|drywall|sheetrock) texture|texture (?:of|on) (?:the )?(?:wall|drywall|sheetrock)|smooth wall)\b/i, 'Wall texture'],
        [sourceMentioned, 'Supply line'],
        [/\bvanity\b/i, 'Vanity'], [/\bcabinet(?:s|ry)?\b/i, 'Cabinet'],
        [/\bbaseboards?\b/i, 'Baseboard'], [/\b(?:door casing|door trim)\b/i, 'Door casing'],
        [/\bcarpet(?:ed|ing)?\b/i, 'Floor carpeting'],
        [/\bfloor(?:ing)?\b/i, 'Floor'], [/\bwall\b/i, 'Wall'],
        [/\bceiling\b/i, 'Ceiling'], [/\bsink\b/i, 'Sink']
    ];
    return descriptions.find(([pattern]) => pattern.test(text))?.[1];
}

export function waterFollowups(room, photos, context, reportedCause, record, signals = []) {
    if (!photos.length && !context && !reportedCause) return [];
    const verified = new Set();
    for (const photo of photos) {
        const check = record.notes['fieldPhotoReview:' + photo.revision];
        if (!photo.qualityWarning && check?.subjectId === room.id && !check.issue && !check.failed) {
            (check.waterEvidence || []).forEach(key => {
                if (key === 'overview' && photo.guidedLabelEdited) return;
                const uncheckedTrim = waterTrimKeys.includes(key) && !check.waterVerifiedTrim?.includes(key);
                verified.add(uncheckedTrim ? key + '-present' : key);
            });
        }
        const confirmation = record.notes['waterEvidenceConfirmed:' + photo.revision];
        if (confirmation?.room === room.id) confirmation.keys.forEach(key => verified.add(key));
    }
    // An overview is a framing label the adjuster can supply. Use the photo's own
    // evidence so an overview in another room or an unattached note cannot count.
    const savedOverview = photos.some(photo => {
        const check = record.notes['fieldPhotoReview:' + photo.revision];
        if (photo.qualityWarning || (check?.subjectId === room.id && check.issue)) return false;
        if (photo.guidedLabelEdited) return / · (?:room )?overview$/i.test(photo.guidedLabel);
        if (check?.subjectId === room.id && !check.failed && check.waterSubject && check.waterSubject !== 'Overview') return false;
        const labeled = / · (?:room )?overview$/i.test(photo.guidedLabel || photo.label || '');
        const note = record.observations[photo.fieldCaptureNoteId];
        return labeled || (note?.fieldCaptureShot === room.id && waterNarrationSubject(note.details || '') === 'Overview');
    });
    const reported = pattern => context.split(/[.!?;\n]/).some(clause =>
        pattern.test(clause) && !/\b(?:no|without)\b.*$/i.test(clause.slice(0, clause.search(pattern))));
    const baseboardPresent = verified.has('baseboard-present') || verified.has('baseboard') || signals.includes('baseboard') || reported(/\bbaseboards?\b/i);
    const cabinet = verified.has('cabinet-present') || signals.includes('cabinet') || reported(/\b(?:vanity|cabinet(?:s|ry)?)\b/i);
    const casingAbsent = /\b(?:no|without)\s+(?:any\s+)?(?:door casing|door trim|casing around the door)\b/i.test(context);
    const conditions = {
        overview: !savedOverview,
        'supply-line': sourceMentioned.test(reportedCause) || reported(sourceMentioned) || signals.includes('supply-line'),
        moisture: true,
        hinge: cabinet || verified.has('drawer'),
        drawer: !/\b(?:no drawers?|without drawers?|doors only)\b/i.test(context) &&
            (cabinet || verified.has('hinge')),
        baseboard: baseboardPresent,
        casing: verified.has('casing-present') ||
            (!casingAbsent && (baseboardPresent || signals.includes('casing') || reported(/\b(?:door casing|door trim)\b/i))),
        texture: verified.has('wall-present') || signals.includes('wall') || reported(/\b(?:walls?|drywall|sheetrock)\b/i)
    };
    return tasks.filter(task => (room.waterRoom || task.key === 'texture') && conditions[task.key] && !verified.has(task.key))
        .map(task => ({ ...task, item: room, kind: 'water-' + task.key }));
}
