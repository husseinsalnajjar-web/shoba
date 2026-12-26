-- كل شي ينزل بالكلاس روم: إعلان بالتطبيق + منشور بقناة التلي (دالة csync)
-- صف لكل منشور كلاس روم: يمنع التكرار، ويكمّل رفع الملفات بالمزامنة الجاية إذا انقطع
create table if not exists public.classroom_feed (
  external_id text primary key,
  subject_id uuid references public.subjects(id) on delete set null,
  ann_id uuid,
  title text not null,
  body text,
  published_at timestamptz,
  due_at timestamptz,
  course_url text,
  mats jsonb not null default '[]'::jsonb,
  tg_msg bigint,
  files_sent int not null default 0,
  tries int not null default 0,
  err text,
  done_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists classroom_feed_open on public.classroom_feed (created_at) where done_at is null;
alter table public.classroom_feed enable row level security;
revoke all on public.classroom_feed from anon, authenticated;
grant all on public.classroom_feed to service_role;
