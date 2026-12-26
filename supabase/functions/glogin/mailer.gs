// سكربت Google Apps Script: يدز رمز الدخول على إيميل الطالب (مجاني، حوالي 100 رسالة باليوم)
// التشغيل: Deploy ← New deployment ← Web app، Execute as: Me، Who has access: Anyone. بعدها افتح رابط Web app مرة وحدة.
// ماكو سر تكتبه: السكربت يولّد مفتاحه بنفسه ويسجّله بسيرفر البوصلة.
var SERVER = "https://htkuiwkklrzgopyycary.supabase.co/functions/v1/glogin";

function doGet() {
  var P = PropertiesService.getScriptProperties(), url = ScriptApp.getService().getUrl(), msg = "مربوط من قبل ✅";
  if (P.getProperty("done") !== url) {
    var key = P.getProperty("key") || (Utilities.getUuid() + Utilities.getUuid()); P.setProperty("key", key);
    Session.getEffectiveUser().getEmail(); // حتى Google تنطي صلاحية معرفة الإيميل
    var r = UrlFetchApp.fetch(SERVER, { method: "post", contentType: "application/json", muteHttpExceptions: true,
      payload: JSON.stringify({ action: "mailer_register", url: url, key: key, oauth: ScriptApp.getOAuthToken() }) });
    var j = {}; try { j = JSON.parse(r.getContentText()); } catch (e) {}
    if (j.ok) { P.setProperty("done", url); msg = "تم الربط ✅"; } else msg = "ما انربط: " + (j.error || r.getResponseCode());
  }
  return HtmlService.createHtmlOutput('<div dir="rtl" style="font:20px sans-serif;text-align:center;margin-top:60px">' + msg + "</div>");
}

function doPost(e) {
  var out = function (o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); };
  try {
    var b = JSON.parse(e.postData.contents), key = PropertiesService.getScriptProperties().getProperty("key");
    if (!key || b.key !== key) return out({ error: "bad key" });
    if (!/^\d{6}$/.test(b.code) || !/^[^\s@,;<>]+@[^\s@,;<>]+$/.test(b.to)) return out({ error: "bad input" });
    var what = b.link ? "ربط إيميلك بحسابك" : "الدخول إلى حسابك";
    MailApp.sendEmail({ to: b.to, name: "البوصلة", subject: "رمز البوصلة: " + b.code,
      body: "رمز " + what + " في البوصلة: " + b.code + "\n\nصالح لمدة 10 دقائق. لا تعطه لأحد.\nإذا لم تطلبه أنت، فتجاهل هذه الرسالة.",
      htmlBody: '<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;max-width:420px;margin:auto;padding:24px;text-align:center;color:#111"><p style="font-size:16px">رمز ' + what + ' في <b>البوصلة</b></p>' +
        '<p dir="ltr" style="font-size:34px;font-weight:bold;letter-spacing:8px;margin:18px 0">' + b.code + '</p><p style="font-size:13px;color:#555;line-height:1.8">صالح لمدة 10 دقائق. لا تعطه لأحد.<br>إذا لم تطلبه أنت، فتجاهل هذه الرسالة.</p></div>' });
    return out({ ok: true, left: MailApp.getRemainingDailyQuota() });
  } catch (err) { return out({ error: String(err).slice(0, 200) }); }
}
