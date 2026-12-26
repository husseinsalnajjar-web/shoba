-- ربط حساب Google بحساب الطالب (دالة glogin بس تقراه: RLS مفعّل وبدون سياسات)
create table if not exists public.google_links (
  sub text primary key,
  uid bigint not null unique,
  email text not null,
  linked_at timestamptz not null default now()
);
alter table public.google_links enable row level security;
revoke all on public.google_links from anon, authenticated;
grant select, insert, update, delete on public.google_links to service_role;
