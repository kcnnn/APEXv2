const encoder = new TextEncoder();
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    return value;
});

function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
}

function zipHeader(size, signature) {
    const view = new DataView(new ArrayBuffer(size));
    view.setUint32(0, signature, true);
    return view;
}

function zipFilename(label, extension, used) {
    const base = String(label || 'Photo').replaceAll(' · ', ' - ').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').trim().replace(/[. ]+$/, '').slice(0, 120) || 'Photo';
    let suffix = 1;
    let name = `${base}.${extension}`;
    while (used.has(name.toLowerCase())) name = `${base} (${++suffix}).${extension}`;
    used.add(name.toLowerCase());
    return encoder.encode(name);
}

export async function packagePhotos(photos, readOriginal) {
    const files = [];
    const directory = [];
    const used = new Set();
    let offset = 0;
    let directorySize = 0;
    let thumbnails = 0;
    let missing = 0;
    for (const [id, photo] of photos) {
        let original;
        try { original = await readOriginal(id); } catch { /* A saved thumbnail can still be exported. */ }
        const source = original || photo.thumbnail;
        if (!source) {
            missing++;
            continue;
        }
        const blob = await (await fetch(source)).blob();
        const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[blob.type];
        if (!extension) {
            missing++;
            continue;
        }
        if (!original) thumbnails++;
        const label = photo.guidedLabel || photo.label;
        const name = zipFilename(original ? label : `${label} (thumbnail)`, extension, used);
        const size = blob.size;
        const checksum = crc32(new Uint8Array(await blob.arrayBuffer()));
        if (used.size > 65535 || offset + size + directorySize + 2 * name.length + 98 > 0xffffffff) {
            throw new Error('This ZIP is too large for a single download.');
        }
        const local = zipHeader(30, 0x04034b50);
        local.setUint16(4, 20, true);
        local.setUint16(6, 0x800, true);
        local.setUint16(12, 33, true);
        local.setUint32(14, checksum, true);
        local.setUint32(18, size, true);
        local.setUint32(22, size, true);
        local.setUint16(26, name.length, true);
        const central = zipHeader(46, 0x02014b50);
        central.setUint16(4, 20, true);
        new Uint8Array(central.buffer, 6, 26).set(new Uint8Array(local.buffer, 4, 26));
        central.setUint32(42, offset, true);
        files.push(local.buffer, name, blob);
        directory.push(central.buffer, name);
        offset += local.byteLength + name.length + size;
        directorySize += central.byteLength + name.length;
    }
    if (!used.size) throw new Error('There are no available photos to download.');
    const end = zipHeader(22, 0x06054b50);
    end.setUint16(8, used.size, true);
    end.setUint16(10, used.size, true);
    end.setUint32(12, directorySize, true);
    end.setUint32(16, offset, true);
    return { zip: new Blob([...files, ...directory, end.buffer], { type: 'application/zip' }), thumbnails, missing };
}

function download(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
}

async function createReport() {
    const report = document.implementation.createHTMLDocument('APEX inspection report');
    const viewport = report.createElement('meta');
    viewport.name = 'viewport';
    viewport.content = 'width=device-width, initial-scale=1';
    report.head.append(viewport);
    const style = report.createElement('style');
    const styles = await Promise.all(['inspection-review.css', 'inspection-field.css'].map(async filename => {
        const response = await fetch(filename);
        if (!response.ok) throw new Error('Report styles could not load. Try again.');
        return response.text();
    }));
    style.textContent = styles.join('\n');
    report.head.append(style);
    const content = document.querySelector('.review-shell').cloneNode(true);
    content.querySelectorAll('.review-manage, .review-actions, .review-edit').forEach(element => element.remove());
    for (const button of content.querySelectorAll('.review-image')) button.replaceWith(...button.childNodes);
    content.querySelectorAll('button, [role="status"]').forEach(element => element.remove());
    report.body.append(content);
    return new Blob(['<!doctype html>\n', report.documentElement.outerHTML], { type: 'text/html;charset=utf-8' });
}

function setupDownload(buttonId, task) {
    const button = document.getElementById(buttonId);
    const status = document.getElementById('reviewDownloadStatus');
    button.onclick = async () => {
        button.disabled = true;
        status.textContent = 'Preparing download…';
        try {
            await InspectionStore.flush();
            status.textContent = await task();
        } catch (error) {
            status.textContent = error.message;
        } finally {
            button.disabled = false;
        }
    };
}

setupDownload('reviewDownloadPhotos', async () => {
    const { zip, thumbnails, missing } = await packagePhotos(Object.entries(InspectionStore.get().photos), id => InspectionStore.getPhoto(id));
    download(zip, 'APEX-labeled-photos.zip');
    return ['Photo ZIP downloaded.', thumbnails && `${thumbnails} thumbnail-only.`, missing && `${missing} unavailable.`].filter(Boolean).join(' ');
});

setupDownload('reviewDownloadReport', async () => {
    await window.refreshReportSummary?.();
    download(await createReport(), 'APEX-inspection-report.html');
    return 'Report downloaded.';
});
