Konteks deployment produksi project ini (JANGAN diubah/dirusak):

\- Frontend di-host di Cloudflare: https://game-offroad.adisiarekjowo.workers.dev (build: `npm run build` -> folder `dist`).

\- Backend multiplayer (`server.js`) di-host di Railway pakai Railpack: https://game-offroad-production.up.railway.app (start command: `node server.js`).



Aturan wajib saat mengedit kode:

1\. Jangan buat atau kembalikan file `Dockerfile` (biarkan tetap `Dockerfile.bak`) agar Railway tetap memakai Railpack.

2\. Di `src/controls.js`, jangan ubah logika `IS\_LOCAL` dan `DEFAULT\_SERVER\_URL` yang mengarah ke `https://game-offroad-production.up.railway.app` saat online (dan `:3001` saat localhost).

3\. Di `src/multiplayer.js`, pertahankan `timeout: 15000` pada `io(url, { reconnectionAttempts: 3, timeout: 15000 })` untuk mengantisipasi cold start Railway.

4\. Fokus hanya pada file yang relevan dengan permintaan di bawah ini, dan jangan ubah konfigurasi build/deploy kecuali diminta.



