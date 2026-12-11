const offlineStatus = document.getElementById('offlineStatus');
if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./apex-offline.js').then(() => navigator.serviceWorker.ready).then(() => {
        if (offlineStatus) offlineStatus.textContent = 'Ready for offline capture on this device.';
    }).catch(() => {
        if (offlineStatus) offlineStatus.textContent = 'Offline app loading is unavailable. Keep this page open for local capture.';
    });
}
