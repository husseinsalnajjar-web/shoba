// فحص قبل الرفع: شغّله بـ  node check.js
// يتأكد إن كل سكربتات index.html سليمة، وإن ماكو أسرار بالملفات.
const fs = require("fs");
const vm = require("vm");

let bad = 0;
const html = fs.readFileSync("index.html", "utf8");

// 1) فحص صياغة كل <script> داخلي
const re = /<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi;
let m, n = 0;
while ((m = re.exec(html))) {
  const attrs = m[1] || "";
  if (/\bsrc=/.test(attrs) || /type=["']?(application\/(ld\+)?json|module|text\/template)/i.test(attrs)) continue;
  n++;
  const line = html.slice(0, m.index).split("\n").length;
  try { new vm.Script(m[2], { filename: `index.html (script يبدي بسطر ${line})` }); }
  catch (e) { bad++; console.log(`❌ خطأ صياغة بالسكربت اللي يبدي بسطر ${line}: ${e.message}`); }
}
console.log(`✔ انفحصت ${n} سكربتات`);

// 1ب) فحص صياغة ملفات الـ JS المنفصلة (مثل claude-v3.js) إذا موجودة
const jsFiles = fs.readdirSync(".").filter((f) => /\.js$/.test(f) && f !== "check.js");
for (const f of jsFiles) {
  try { new vm.Script(fs.readFileSync(f, "utf8"), { filename: f }); }
  catch (e) { bad++; console.log(`❌ خطأ صياغة بملف ${f}: ${e.message}`); }
}
if (jsFiles.length) console.log(`✔ انفحصت ${jsFiles.length} ملف JS منفصل`);

// 2) فحص الأسرار
const files = ["index.html", "sw.js", "manifest.webmanifest", ...fs.readdirSync(".").filter((f) => /\.(js|css)$/.test(f) && !["sw.js", "check.js"].includes(f))].filter((f) => fs.existsSync(f));
const secrets = [
  [/\b\d{8,10}:[A-Za-z0-9_-]{35}\b/, "توكن بوت تيليجرام"],
  [/service_role/i, "مفتاح SERVICE_ROLE"],
  [/sk-[A-Za-z0-9]{20,}/, "مفتاح API"],
];
for (const f of files) {
  const t = fs.readFileSync(f, "utf8");
  for (const [r, name] of secrets) if (r.test(t)) { bad++; console.log(`❌ ${f}: بيه شي يشبه ${name}، شيله قبل الرفع`); }
}

// 3) تأكد إن الملف مو مقصوص
if (!/<\/html>\s*$/i.test(html)) { bad++; console.log("❌ index.html ما ينتهي بـ </html>، يمكن انقص أو انكتب نصه"); }

if (bad) { console.log(`\n🛑 ${bad} مشكلة. لا ترفع.`); process.exit(1); }
console.log("\n✅ كلشي سليم، تگدر ترفع.");
