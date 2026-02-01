self.addEventListener('install', (e) => {
    console.log('[Service Worker] Install');
});

self.addEventListener('fetch', (e) => {
    // Network first for game
    e.respondWith(
        fetch(e.request).catch(() => {
            // Fallback or offline page if wanted, but fine for now
            return new Response('Offline - Game requires internet');
        })
    );
});
