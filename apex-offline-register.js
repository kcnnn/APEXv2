const offlineStatus = document.getElementById('offlineStatus');
const appUpdate = document.getElementById('appUpdate');
if ('serviceWorker' in navigator) {
    const worker = navigator.serviceWorker;
    let controller = worker.controller;
    worker.addEventListener('controllerchange', () => {
        const next = worker.controller;
        if (controller && next && next !== controller && appUpdate) appUpdate.hidden = false;
        controller = next;
    });
    worker.register('./apex-offline.js', { updateViaCache: 'none' }).then(registration => {
        let lastCheck = 0;
        const check = () => {
            if (!navigator.onLine || document.hidden || Date.now() - lastCheck < 15000) return;
            lastCheck = Date.now();
            void registration.update().catch(() => {});
        };
        document.addEventListener('visibilitychange', check);
        window.addEventListener('online', check);
        window.addEventListener('pageshow', event => { if (event.persisted) check(); });
        return worker.ready;
    }).then(() => {
        if (offlineStatus) offlineStatus.textContent = 'Ready for offline capture on this device.';
    }).catch(() => {
        if (offlineStatus) offlineStatus.textContent = 'Offline app loading is unavailable. Keep this page open for local capture.';
    });
}
