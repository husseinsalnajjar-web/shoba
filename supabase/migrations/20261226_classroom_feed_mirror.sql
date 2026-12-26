-- رقم نسخة منشور القناة بكروب الطلاب (حتى تتعدل وتنحذف ويه الأصل)
alter table public.classroom_feed add column if not exists grp_tg bigint;
