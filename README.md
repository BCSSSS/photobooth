# 💌 Luminae Photobooth

Photobooth online untuk dua orang yang foto bareng dari device/lokasi berbeda, real-time, pakai Supabase.

## Cara kerja singkat
1. Orang A klik **Buat Sesi** → dapat kode 5 karakter.
2. Orang A share kode itu ke Orang B → Orang B klik **Gabung Sesi** + masukkan kode.
3. Saat berdua sudah online, Host (Orang A) pilih layout & filter, lalu klik **Mulai Foto**.
4. Kedua device hitung mundur bareng (disinkronkan via Supabase Realtime Broadcast), ambil 4 pose masing-masing dari kamera sendiri.
5. Tiap foto dikirim ke device pasangan lewat broadcast, lalu digabung jadi satu frame "duo" (kiri = host, kanan = guest) untuk tiap pose.
6. 4 frame duo itu disusun jadi strip / grid / single sesuai pilihan, dengan filter yang dipilih, lalu bisa di-download sebagai PNG.

## Setup

### 1. Jalankan SQL
Buka Supabase Dashboard → SQL Editor → jalankan isi `schema.sql`. Ini akan:
- Membuat tabel `sessions`
- Mengaktifkan RLS dengan policy publik (read/insert/update) karena app ini tanpa login
- Menambahkan tabel `sessions` ke publication `supabase_realtime` agar perubahan layout/filter tersinkron otomatis ke kedua peer

### 2. Cek kredensial
File `config.js` sudah saya isi dengan URL & anon key yang kamu berikan:
```
SUPABASE_URL = "https://zzqfxlqeytnllqovmtyb.supabase.co"
```
Kalau suatu saat ganti project, tinggal update dua variabel di file itu.

### 3. Jalankan secara lokal
Karena `app.js` pakai ES module (`type="module"`), buka filenya lewat local server, bukan `file://` langsung. Contoh:
```bash
cd photobooth
python3 -m http.server 8080
# buka http://localhost:8080
```
Atau pakai extension "Live Server" di VS Code.

### 4. Deploy
Folder ini 100% static (HTML/CSS/JS) — tinggal upload ke Vercel, Netlify, Cloudflare Pages, atau GitHub Pages. Tidak perlu build step.

⚠️ **Penting:** karena pakai kamera (`getUserMedia`), browser mewajibkan HTTPS (kecuali di `localhost`). Pastikan hosting kamu pakai HTTPS — Vercel/Netlify/Cloudflare Pages otomatis HTTPS.

## Catatan teknis
- **Tidak ada Supabase Storage** dipakai — sesuai requirement "download aja", semua foto dikirim langsung antar browser lewat Supabase Realtime Broadcast (base64), tidak disimpan permanen di server. Lebih hemat & privat.
- **RLS publik**: karena tidak ada sistem login, tabel `sessions` dibuka untuk publik baca/tulis. Datanya cuma kode sesi + pilihan layout/filter, tidak sensitif. Kalau mau lebih aman, bisa tambahkan auto-cleanup (lihat komentar `pg_cron` di `schema.sql`) supaya sesi lama otomatis terhapus.
- **Sinkronisasi countdown**: dipicu lewat event broadcast `go` dari host, sehingga kedua device mulai hitung mundur hampir bersamaan (selisih biasanya < 1 detik tergantung latency).
- **6 filter foto**: Natural, Pastel Dream, Vintage, Klasik B&W, Dreamy Glow, Candy Pop — diterapkan via canvas `filter` saat compose, juga dipratinjau live di kamera.
- **3 layout hasil**: Strip (4 vertikal), Grid 2x2, Single (1 foto besar).

## Struktur file
```
photobooth/
├── index.html     # struktur halaman (home, room, booth, result)
├── style.css       # desain kawaii pastel
├── app.js          # logic utama (Supabase, kamera, compose)
├── config.js       # kredensial Supabase
└── schema.sql      # setup database
```
