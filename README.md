# War Gamer — AR Shooter

لعبة تصويب بالواقع المعزز تعمل في المتصفح (الوضع الأفقي) مع حسابات لاعبين ولوحة متصدرين.

## التشغيل
```
node server.js
```
ثم افتح http://localhost:3000 (يتطلب Node 18+).

## المحتويات
- `index.html` — اللعبة
- `server.js` — خادم ثابت + حسابات + API للمتصدرين
- `assets/` — صور الأسلحة (القوائم)
- `assets/fp/` — إطارات منظور الشخص الأول: `<weapon>_idle.webp` (حالة الهجوم) و`<weapon>_reload.webp` (تبديل الذخيرة) + `grenade_hands.webp` و`nade.webp` (رمي القنبلة)

## الحسابات
- كل لاعب يحصل على **رقم ID فريد (8 أرقام)** عند إنشاء الحساب، ويدخل بالـ ID وكلمة المرور.
- زر **متابعة عبر Google** (يتطلب `GOOGLE_CLIENT_ID`)؛ يُنشئ حسابًا برقم ID تلقائيًا أول مرة.
- النتائج في المتصدرين تُسجَّل بحساب اللاعب فقط (الضيف تُحفظ نتيجته محليًا).

## قاعدة البيانات الموحدة (Supabase)
الجداول في مشروع Supabase الرئيسي بالبادئة `wg_`: `wg_players` و`wg_sessions` و`wg_scores` (RLS مفعّل، الوصول عبر مفتاح الخادم فقط).

متغيرات البيئة على Railway:

| المتغير | الوظيفة |
|---|---|
| `SUPABASE_URL` | رابط المشروع `https://<ref>.supabase.co` |
| `SUPABASE_SERVICE_KEY` | مفتاح `service_role` (سرّي، للخادم فقط) |
| `GOOGLE_CLIENT_ID` | OAuth Client ID من Google Cloud (Web) — أضف رابط الموقع ضمن Authorized JavaScript origins |
| `ADMIN_PASSWORD` | كلمة مرور لوحة التحكم على المسار `/admin` (إن لم تُضبط تبقى اللوحة معطّلة) |

بدون متغيرات Supabase يعمل الخادم بملفات JSON محلية (`users.json` / `scores.json`) وهي تُمسح مع كل نشر جديد على Railway.
