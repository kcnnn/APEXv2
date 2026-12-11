const oppositeSlopes = [
    ['front-slope', 'rear-slope', 'front and rear'],
    ['right-slope', 'left-slope', 'right and left'],
    ['north', 'south', 'north and south'],
    ['east', 'west', 'east and west']
];
const slopeIds = new Set(oppositeSlopes.flatMap(([first, second]) => [first, second]));

export function gableAssumption(record) {
    if (record.notes?.fieldCapture?.loss !== 'hail') return '';
    const photographed = new Set(Object.values(record.photos || {})
        .filter(photo => photo.storageStatus === 'saved' && slopeIds.has(photo.fieldCaptureShot))
        .map(photo => photo.fieldCaptureShot));
    if (photographed.size !== 2) return '';
    const pair = oppositeSlopes.find(([first, second]) => photographed.has(first) && photographed.has(second));
    return pair ? `Roof: assumed gable based on photos of the ${pair[2]} slopes.` : '';
}
