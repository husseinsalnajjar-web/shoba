-- كشف تعديل الدكتور على إعلانه: بصمة النص، وقت التعديل، والجديد اللي بعده ما نزل بالقناة
alter table public.classroom_feed add column if not exists src_hash text, add column if not exists edited_at timestamptz, add column if not exists edit jsonb;
