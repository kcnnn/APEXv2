const store = window.InspectionStore;
const form = document.getElementById('estimateForm');
const editor = document.getElementById('estimateEditor');
const rows = document.getElementById('estimateRows');
const empty = document.getElementById('estimateEmpty');
const status = document.getElementById('estimateStatus');
const field = name => form.elements.namedItem(name);
const editorLabel = editor.querySelector('summary');
let editing;

const units = new Map([
    ['ea', 'EA'], ['each', 'EA'], ['item', 'EA'], ['items', 'EA'],
    ['lf', 'LF'], ['linear feet', 'LF'], ['linear foot', 'LF'],
    ['sf', 'SF'], ['square feet', 'SF'], ['square foot', 'SF'],
    ['sq', 'SQ'], ['square', 'SQ'], ['squares', 'SQ']
]);
const countWords = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const countPattern = '\\d+|' + countWords.join('|');
const splashguardScope = new RegExp('^replace\\s+(?:(' + countPattern + ')\\s+)?(?:(?:the|damaged|gutter)\\s+)*splash[ -]?guards?\\b', 'i');
const codePattern = /^[A-Z]{3}\s+[A-Z0-9][A-Z0-9&+_-]{0,19}$/;

function dictatedLine(note, text) {
    // Codes supplied by the adjuster are carried through verbatim apart from casing and spacing.
    const reference = /^\s*xactimate(?:\s+(?:code|line item))?\s+([a-z]{3}\s+[a-z0-9][a-z0-9&+_-]{0,19})\s*(?:[,;:–—-]\s*|\s+)(.+)$/i.exec(text);
    const scope = reference?.[2]?.trim() || text.trim().replace(/^scope\s*:\s*/i, '');
    const namedSplashguard = note.component === 'Gutter splashguard' || /\bgutter\s+splash[ -]?guards?\b/i.test(scope);
    const splashguard = namedSplashguard ? splashguardScope.exec(scope) : null;
    const explicitScope = /^scope\s*:/i.test(text.trim()) || /^(?:repair|replace|remove|detach and reset)\s+\S/i.test(scope);
    if (!scope || (!reference && !explicitScope)) return null;
    const measurement = /^(?:(?:repair|replace|remove|detach and reset|clean|paint)\s+)?(\d+(?:\.\d+)?)\s*(linear feet|linear foot|square feet|square foot|each|items?|squares?|ea|lf|sf|sq)\b/i.exec(scope);
    const count = splashguard?.[1]?.toLowerCase();
    const quantity = measurement?.[1] || (count && (Number(count) || countWords.indexOf(count))) || '';
    return {
        code: reference ? reference[1].toUpperCase().replace(/\s+/g, ' ') : splashguard ? 'SFG GSG' : '',
        description: scope,
        quantity: Number(quantity) > 0 ? quantity : '',
        unit: Number(quantity) > 0 ? (measurement ? units.get(measurement[2].toLowerCase()) : 'EA') : '',
        location: note.location || note.section || ''
    };
}

function estimateLines(record) {
    const lines = new Map();
    for (const [id, note] of Object.entries(record.observations || {})) {
        if (note.section === 'Interview' || typeof note.details !== 'string') continue;
        const seen = new Set();
        for (const text of note.details.split(/\n+|(?<=[.!?])\s+/)) {
            const line = dictatedLine(note, text);
            if (!line) continue;
            const key = JSON.stringify([line.code, line.description.toLowerCase()]);
            if (seen.has(key)) continue;
            seen.add(key);
            lines.set('observation:' + JSON.stringify([id, key]), { ...line, noteId: id });
        }
    }
    for (const [id, line] of Object.entries(record.notes?.xactimateLines || {})) {
        if (line && (!line.noteId || record.observations?.[line.noteId])) {
            lines.set(id, line);
        } else {
            lines.delete(id);
        }
    }
    return lines;
}

function persistLine(id, line) {
    const record = store.get();
    store.note('xactimateLines', { ...record.notes?.xactimateLines, [id]: line });
}

function editLine(id, line) {
    editing = id;
    editor.open = true;
    editorLabel.textContent = 'Edit line item';
    for (const name of ['code', 'description', 'quantity', 'unit', 'location', 'noteId']) {
        field(name).value = line[name] || '';
    }
    field('code').focus();
}

function closeEditor() {
    editing = undefined;
    form.reset();
    editorLabel.textContent = 'Add a line item';
    editor.open = false;
}

function render() {
    const record = store.get();
    const observations = record.observations || {};
    const lines = estimateLines(record);
    empty.hidden = lines.size > 0;

    const selectedNote = field('noteId').value;
    field('noteId').replaceChildren(new Option('Choose an observation', ''));
    for (const [id, note] of Object.entries(observations)) {
        const caption = [note.location || note.section, note.component || note.details?.slice(0, 70)].filter(Boolean).join(' · ');
        field('noteId').add(new Option(caption || 'Inspection observation', id));
    }
    field('noteId').value = selectedNote in observations ? selectedNote : '';

    rows.replaceChildren(...[...lines].map(([id, line]) => {
        const card = document.createElement('article');
        card.className = 'estimate-line';
        const title = document.createElement('h3');
        title.textContent = (line.code || 'Code to confirm') + ' · ' + line.description;
        card.append(title);
        const note = observations[line.noteId];
        const photo = note && record.photos?.[note.photoId];
        for (const text of [
            line.quantity ? line.quantity + ' ' + line.unit : 'Quantity to confirm',
            line.location,
            note?.details ? 'Observation: ' + note.details : '',
            photo ? 'Photo: ' + (photo.guidedLabel || photo.label) : ''
        ].filter(Boolean)) {
            const paragraph = document.createElement('p');
            paragraph.textContent = text;
            card.append(paragraph);
        }
        const edit = document.createElement('button');
        edit.type = 'button';
        edit.className = 'review-manage';
        edit.textContent = 'Edit';
        edit.onclick = () => editLine(id, line);
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'review-manage';
        remove.textContent = 'Remove';
        remove.onclick = () => {
            try {
                persistLine(id, null);
                if (editing === id) closeEditor();
                status.textContent = 'Line item removed.';
            } catch (error) { status.textContent = error.message; }
        };
        card.append(edit, remove);
        return card;
    }));
}

form.onsubmit = event => {
    event.preventDefault();
    const code = field('code').value.trim().toUpperCase().replace(/\s+/g, ' ');
    const description = field('description').value.trim();
    const quantity = field('quantity').value;
    const unit = field('unit').value.trim().toUpperCase();
    if ((code && !codePattern.test(code)) || !description) {
        status.textContent = 'Enter a work description and, if known, a category and item code such as SFG GSG.';
        return;
    }
    if (Boolean(quantity) !== Boolean(unit) || (quantity && Number(quantity) <= 0)) {
        status.textContent = 'Enter a positive quantity and a unit, or leave both blank.';
        return;
    }
    try {
        persistLine(editing || 'manual:' + crypto.randomUUID(), {
            code, description, quantity, unit, location: field('location').value.trim(), noteId: field('noteId').value
        });
        closeEditor();
        status.textContent = 'Line item saved.';
    } catch (error) { status.textContent = error.message; }
};

document.getElementById('estimateCancel').onclick = closeEditor;
window.addEventListener('inspection-record-changed', render);
window.addEventListener('storage', render);
render();
