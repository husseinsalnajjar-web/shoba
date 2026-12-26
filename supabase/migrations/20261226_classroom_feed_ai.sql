-- ترتيب منشور القناة بالذكاء: النوع والعنوان والمعلومات المهمة (منسوخة من نص الدكتور) وأسماء الروابط
alter table public.classroom_feed add column if not exists ai jsonb;
