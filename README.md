# Bucket Storage (UAS Cloud Computing)

Simulasi object storage berbasis web: bucket, folder, upload (drag & drop), pencarian, dan hapus bucket.

**Arsitektur:** Browser (HTML/CSS/JS) -> Express (Node.js) -> Supabase Postgres (metadata) + Supabase Storage (isi file).

## Struktur proyek
- `server.js` : REST API Express (bucket, folder, upload, pencarian)
- `seed.js` : membuat 5 bucket wajib + folder awal
- `lib.js` : koneksi Supabase
- `public/index.html` : antarmuka (frontend)
- `.env.example` : contoh konfigurasi (salin menjadi `.env`)

## Menjalankan di laptop (Windows PowerShell)
```
npm install
copy .env.example .env      # lalu isi SUPABASE_URL dan SUPABASE_SECRET_KEY
npm run seed                # membuat 5 bucket + folder
npm start                   # buka http://localhost:3000
```

## Deploy ke Render
1. Push proyek ke GitHub (file `.env` tidak ikut karena ada di `.gitignore`).
2. Render -> New -> Web Service -> pilih repository.
3. Build Command: `npm install`  |  Start Command: `node server.js`  |  Instance: Free.
4. Environment Variables: `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `STORAGE_BUCKET=bucket-storage`.
5. Setelah status **Live**, buka URL `https://nama-app.onrender.com`.

Catatan: layanan gratis Render tidur setelah 15 menit tanpa akses; request pertama bisa lambat 30-60 detik.

## Endpoint API
| Method | Path | Fungsi |
|---|---|---|
| GET/POST | `/api/buckets` | Daftar / buat bucket |
| DELETE | `/api/buckets/:id` | Hapus bucket beserta isinya |
| GET | `/api/buckets/:id/objects?folder=` | Isi folder (folder, file, breadcrumb) |
| POST | `/api/buckets/:id/folders` | Buat folder |
| DELETE | `/api/folders/:id` | Hapus folder |
| POST | `/api/buckets/:id/upload` | Upload file (PDF/DOCX/XLSX/JPG, maks. 10 MB) |
| DELETE | `/api/files/:id` | Hapus file |
| GET | `/api/search?q=&bucket=` | Cari file dan folder berdasarkan nama |
