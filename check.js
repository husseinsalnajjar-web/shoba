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

// 1ج) فحص صياغة office/index.html إذا موجود
if (fs.existsSync("office/index.html")) {
  const off = fs.readFileSync("office/index.html", "utf8");
  const reO = /<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi;
  let mo, no = 0;
  while ((mo = reO.exec(off))) {
    const attrs = mo[1] || "";
    if (/\bsrc=/.test(attrs) || /type=["']?(application\/(ld\+)?json|module|text\/template)/i.test(attrs)) continue;
    no++;
    const line = off.slice(0, mo.index).split("\n").length;
    try { new vm.Script(mo[2], { filename: `office/index.html (script يبدي بسطر ${line})` }); }
    catch (e) { bad++; console.log(`❌ خطأ صياغة في office/index.html بسطر ${line}: ${e.message}`); }
  }
  console.log(`✔ انفحصت ${no} سكربتات في office/index.html`);
  if (!/<\/html>\s*$/i.test(off)) { bad++; console.log("❌ office/index.html ما ينتهي بـ </html>"); }
}

// 2) فحص الأسرار
const files = ["index.html", "office/index.html", "sw.js", "manifest.webmanifest", ...fs.readdirSync(".").filter((f) => /\.(js|css)$/.test(f) && !["sw.js", "check.js"].includes(f))].filter((f) => fs.existsSync(f));
const secrets = [
  [/\b\d{8,10}:[A-Za-z0-9_-]{35}\b/, "توكن بوت تيليجرام"],
  [/service_role/i, "مفتاح SERVICE_ROLE"],
  [/sk-[A-Za-z0-9]{20,}/, "مفتاح API"],
];
for (const f of files) {
  const t = fs.readFileSync(f, "utf8");
  for (const [r, name] of secrets) if (r.test(t)) { bad++; console.log(`❌ ${f}: بيه شي يشبه ${name}، شيله قبل الرفع`); }
}


// 3ب) فحص ملفات الـ Service Worker (مرة انمسح سطر CACHE بالغلط)
for (const [f, r] of [["sw.js", /const CACHE = "shoba-v\d+";/], ["map/sw.js", /const C ?= ?"map-v\d+"/]]) {
  if (!fs.existsSync(f)) continue;
  const t = fs.readFileSync(f, "utf8");
  try { new vm.Script(t, { filename: f }); } catch (e) { bad++; console.log(`❌ خطأ صياغة بـ ${f}: ${e.message}`); }
  if (!r.test(t)) { bad++; console.log(`❌ ${f}: سطر نسخة الكاش مفقود أو متغيّر`); }
}
console.log("✔ انفحص sw.js و map/sw.js");

// 3ج) فحص صياغة دوال Supabase (إذا esbuild متوفر)
try {
  const { execSync } = require("child_process");
  const fns = fs.readdirSync("supabase/functions").map((d) => `supabase/functions/${d}/index.ts`).filter((f) => fs.existsSync(f));
  for (const f of fns) {
    try { execSync(`npx --no-install esbuild "${f}"`, { stdio: "pipe" }); }
    catch (e) { const msg = String(e.stderr || e.message); if (/could not determine executable|not found|missing packages|ENOENT/i.test(msg)) throw new Error("noesbuild"); bad++; console.log(`❌ خطأ صياغة بـ ${f}:\n${msg.split("\n").slice(0, 4).join("\n")}`); }
  }
  console.log(`✔ انفحصت ${fns.length} دالة Supabase`);
} catch (e) { if (e.message === "noesbuild") console.log("ℹ️ esbuild مو منصّب، تخطّيت فحص الدوال (npm i -D esbuild)"); else throw e; }

// 3) تأكد إن الملف مو مقصوص
if (!/<\/html>\s*$/i.test(html)) { bad++; console.log("❌ index.html ما ينتهي بـ </html>، يمكن انقص أو انكتب نصه"); }

if (bad) { console.log(`\n🛑 ${bad} مشكلة. لا ترفع.`); process.exit(1); }
console.log("\n✅ كلشي سليم، تگدر ترفع.");
