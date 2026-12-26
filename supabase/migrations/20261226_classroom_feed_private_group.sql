-- قوائم النتائج للكروب الخاص (grp=open) والمنشور الموجه للمالك (grp=me). النص نفسه ما ينحفظ
alter table public.classroom_feed add column if not exists grp text, add column if not exists grp_msgs jsonb;
