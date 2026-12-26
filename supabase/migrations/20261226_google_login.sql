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

-- رموز الإيميل: الرمز نفسه ما ينحفظ (بس بصمته)، وتنمسح بعد يومين
create unique index if not exists google_links_email on public.google_links (email);
create table if not exists public.mail_codes (
  rid uuid primary key,
  email text not null,
  uid bigint,
  hash text not null,
  exp timestamptz not null,
  tries int not null default 0,
  sent boolean not null default false,
  ip text,
  at timestamptz not null default now()
);
create index if not exists mail_codes_at on public.mail_codes (at);
alter table public.mail_codes enable row level security;
revoke all on public.mail_codes from anon, authenticated;
grant select, insert, update, delete on public.mail_codes to service_role;
