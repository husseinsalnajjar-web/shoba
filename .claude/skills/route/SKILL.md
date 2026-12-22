---
name: route
description: يحلل الطلب ويوديه لأرخص موديل يكفيه (haiku / sonnet / الجلسة نفسها) حتى نقلل الاستهلاك. استخدمه لأي طلب شغل بالمشروع قبل ما تبدي، خصوصاً البحث والترجمة والتعديلات الصغيرة.
---

# /route — توجيه الطلب لأرخص موديل مناسب

صنّف الطلب، ثم نفّذه حسب الجدول. لا تقرأ ملفات قبل التصنيف.

| الصنف | أمثلة | التنفيذ |
|---|---|---|
| **بسيط** | بحث عن دالة/نص، سؤال عن مكان شي، إضافة ترجمة لـ `D`، تعديل نص أو لون، تشغيل `node check.js` | Agent بـ `model: "haiku"` (general-purpose)، مع المسار والسطر من graphify |
| **متوسط** | ميزة صغيرة، تصليح باگ واضح، تعديل دالة Supabase وحدة، مراجعة diff | Agent بـ `model: "sonnet"` |
| **صعب** | تصميم ميزة تمس ملفات كثيرة، أمان/صلاحيات/تسجيل دخول، باگ غامض، قرار معماري | Agent بـ `model: "opus"` (المالك وافق على هالتصعيد) |

## قواعد
1. ابدأ دائماً بـ graphify بدل قراءة الملفات: `graphify def NAME`، `graphify callers NAME`، `graphify outline FILE`، `graphify query "..."`. اقرأ بس الأسطر اللي يدلّك عليها.
2. اعطِ الوكيل كل السياق اللازم بالـ prompt (الملف، السطر، المطلوب بالضبط، قواعد CLAUDE.md المتعلقة) حتى ما يعيد البحث.
3. الشغل اللي يمس `_shared/`، webreg، acct، صلاحيات api، أو chat/chatx = **صعب** دائماً، وبعده وكيل `security-reviewer`.
4. نص واجهة جديد → بعده وكيل `i18n-checker` (يشتغل على haiku).
5. إذا فشل الوكيل الرخيص أو رجّع شي ناقص، صعّد درجة وحدة، لا تعيد نفس الموديل.
6. لا تفتح وكيل لشغلة تخلص بأمر واحد (grep أو graphify): سوّيها مباشرة.

ملاحظة: الجلسة الرئيسية ثابتة على Sonnet (`.claude/settings.json`). هي توجّه بس، والصعب تصعّده لـ Opus.
6. Roles. Executor: Sonnet 5.6 (the main session). Consultant: Opus 5.5 via the `advisor-opus55` agent (read-only).
   Escalation: Opus 5.6 via the `advisor-opus56` agent (read-only), ONLY when the Opus 5.5 consult did not solve it
   (same failure repeats, answer does not cover the problem, or no clear way forward). Give it: the goal, what was tried, why it did not work.
7. Consult before starting any task longer than a few steps, when stuck or changing approach, and before declaring done (after saving/committing).
   Advisors advise; Sonnet executes.
8. Opus never implements unless the owner explicitly asks for it in that task. Say so in the reply if he did.
9. The session's own model is the owner's choice (Sonnet 5.6 expected). If it differs, mention it in one line and carry on.
