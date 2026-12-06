// Conservative, on-device checks for common capture problems.
export function cameraPhotoWarning(canvas) {
    const preview = document.createElement('canvas');
    preview.width = 160;
    preview.height = Math.max(1, Math.round(160 * canvas.height / canvas.width));
    const context = preview.getContext('2d', { willReadFrequently: true });
    context.drawImage(canvas, 0, 0, preview.width, preview.height);
    const { data } = context.getImageData(0, 0, preview.width, preview.height);
    const luminance = new Float32Array(data.length / 4);
    let dark = 0;
    let bright = 0;
    let edges = 0;
    let edgesInFocus = 0;
    for (let index = 0; index < luminance.length; index++) {
        const offset = index * 4;
        const light = .2126 * data[offset] + .7152 * data[offset + 1] + .0722 * data[offset + 2];
        luminance[index] = light;
        if (light < 24) dark++;
        if (light > 242) bright++;
        if (index > preview.width && index % preview.width) {
            const contrast = Math.max(Math.abs(light - luminance[index - 1]), Math.abs(light - luminance[index - preview.width]));
            if (contrast > 7) edges++;
            if (contrast > 24) edgesInFocus++;
        }
    }
    if (dark > luminance.length * .85) return 'Very dark. Try more light.';
    if (bright > luminance.length * .9) return 'Very bright. Try a different angle.';
    if (edges > luminance.length * .09 && edgesInFocus / edges < .02) return 'May be blurry. Hold steady and retake.';
    return '';
}
