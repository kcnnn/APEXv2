export const downspoutMaterialRecorded = transcript =>
    /\bdown[ -]?spouts?\b(?:\s+(?:is|are|painted|unpainted|made|of|from|an?|material|unknown)){0,6}\s+(?:alumin(?:um|ium)|plastic|pvc|vinyl|steel|copper|other|unknown)\b|\b(?:alumin(?:um|ium)|plastic|pvc|vinyl|steel|copper)\s+down[ -]?spouts?\b/i.test(transcript);

export const downspoutPaintRecorded = transcript =>
    /\bdown[ -]?spouts?\b[^.!?;\n]{0,30}\b(?:painted|unpainted|paint finish unknown)\b/i.test(transcript);

export async function elevationEdgeImages(image) {
    if (!window.createImageBitmap) return [];
    const bitmap = await createImageBitmap(await (await fetch(image)).blob());
    try {
        const width = Math.ceil(bitmap.width * .42);
        const scale = Math.min(1, 1600 / bitmap.height);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const context = canvas.getContext('2d');
        return [0, bitmap.width - width].map(left => {
            context.drawImage(bitmap, left, 0, width, bitmap.height, 0, 0, canvas.width, canvas.height);
            return { type: 'image', source: { type: 'base64', media_type: 'image/jpeg',
                data: canvas.toDataURL('image/jpeg', .9).split(',')[1] } };
        });
    } finally {
        bitmap.close();
    }
}
