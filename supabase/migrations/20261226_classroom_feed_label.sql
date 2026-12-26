-- عبارة تنكتب فوق منشور القناة (مثل «تجربة رفع»)، فارغة للمنشورات العادية
alter table public.classroom_feed add column if not exists label text;
