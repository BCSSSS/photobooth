-- ============================================
-- Luminae Photobooth — Supabase schema setup
-- Jalankan di Supabase Dashboard > SQL Editor
-- ============================================

create table if not exists public.sessions (
  code text primary key,
  layout text not null default 'strip',      -- 'strip' | 'grid' | 'single'
  filter text not null default 'none',       -- 'none' | 'vintage' | 'pastel' | 'bw' | 'glow' | 'pop'
  status text not null default 'waiting',    -- 'waiting' | 'ready' | 'countdown' | 'capturing' | 'done'
  countdown_start timestamptz,               -- waktu server saat host menekan "Mulai"
  shot_index int not null default 0,         -- foto ke berapa yang sedang diambil (0-3)
  created_at timestamptz not null default now()
);

-- Row Level Security: dibuka publik karena tidak ada login,
-- akses dibatasi lewat kode sesi acak (bukan untuk data sensitif).
alter table public.sessions enable row level security;

create policy "public can read sessions"
  on public.sessions for select
  using (true);

create policy "public can create sessions"
  on public.sessions for insert
  with check (true);

create policy "public can update sessions"
  on public.sessions for update
  using (true);

-- Bersihkan sesi lama otomatis (opsional, butuh pg_cron extension)
-- select cron.schedule('cleanup-sessions', '0 * * * *',
--   $$ delete from public.sessions where created_at < now() - interval '6 hours' $$
-- );

-- PENTING: aktifkan Realtime untuk tabel ini.
-- Dashboard > Database > Replication > toggle "sessions" ON.
-- Atau jalankan:
alter publication supabase_realtime add table public.sessions;
