// ═══════════════════════════════════════════════════════════════
// البوصلة — إضافات Claude v3 (ملف منفصل حتى يندمج بسهولة ويه أي فرع)
// - حاسبة المعدل (فصلي + تراكمي + التقدير)
// - شگد أحتاج بالنهائي حتى أنجح أو أوصل لهدفي
// - غياباتي: عدّاد غياب بالساعات حسب تعليمات بولونيا (أي غياب تنبيه، إنذار نهائي عند ساعات أسبوعين، رسوب إذا تجاوزها)
// - اختصارات كيبورد للحاسبة + اختصارات أيقونة التطبيق (?tab=)
// كل البيانات تنحفظ بجهاز الطالب بس (localStorage). ما يلمس Supabase ولا تسجيل الدخول.
// ═══════════════════════════════════════════════════════════════
(function () {
  "use strict";
  if (typeof S === "undefined" || typeof render !== "function" || typeof sheet !== "function") return;

  const _esc = typeof esc === "function" ? esc : (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const _hap = () => { try { haptic(); } catch (e) {} };
  const _toast = (m) => { try { toast(m); } catch (e) {} };
  const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || "null"); return v == null ? d : v; } catch (e) { return d; } };
  const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  const num = (v) => { const n = parseFloat(String(v).replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/[۰-۹]/g, (d) => "۰۱۲۳۴۵۶۷۸۹".indexOf(d)).replace(/[,٫]/, ".")); return isFinite(n) ? n : NaN; };
  const r1 = (n) => Math.round(n * 100) / 100;

  // ───────── التقدير حسب النظام العراقي ─────────
  const grade = (a) => a >= 90 ? ["امتياز", "ok"] : a >= 80 ? ["جيد جداً", "ok"] : a >= 70 ? ["جيد", "ok"] : a >= 60 ? ["متوسط", "warn"] : a >= 50 ? ["مقبول", "warn"] : ["راسب", "bad"];

  // ───────── حاسبة المعدل ─────────
  const GK = "cv3.gpa";
  const GPA_DISC = `<div class="cv3disc"><b>⚠️ للمساعدة بس، مو نتيجة رسمية</b>
    الحساب تقديري وممكن يختلف عن طريقة القسم (مثلاً بنظام بولونيا الوحدات هي وحدات ECTS، وأوزان المواد يحددها القسم).
    النتيجة الرسمية هي اللي تعلنها الكلية والقسم بس، والتطبيق والقائمين عليه مو مسؤولين عن أي اعتماد عليه.
    الحساب بجهازك وما يوصل لأي أحد.</div>`;
  const GPA_HOW = `<details class="cv3how"><summary>شلون ينحسب المعدل؟</summary><div>
    <p><b>المعدل الفصلي</b> = مجموع (درجة كل مادة × وحداتها) ÷ مجموع الوحدات. يعني المادة اللي وحداتها أكثر تأثر أكثر.</p>
    <p><b>مثال:</b> مادة 90 بـ 3 وحدات ومادة 70 بـ 2 وحدة: (90×3 + 70×2) ÷ 5 = 82.</p>
    <p><b>التراكمي</b> = نفس الطريقة بس ويه معدلك السابق وعدد وحداته.</p>
    <p><b>التقدير:</b> 90 وفوگ امتياز، 80 جيد جداً، 70 جيد، 60 متوسط، 50 مقبول، وأقل من 50 راسب.</p>
    <p class="cv3note" style="margin:6px 0 0">حط وحدات كل مادة مثل ما مكتوبة بخطة القسم. إذا ما تعرفها خليها 3 لكل المواد وراح يطلع معدل بسيط.</p></div></details>`;
  function gpaData() {
    const d = load(GK, null);
    if (d && Array.isArray(d.rows)) return d;
    const rows = (S.subjects || []).map((s) => ({ n: (s.icon ? s.icon + " " : "") + s.name, u: 3, g: "" }));
    return { rows: rows.length ? rows : [{ n: "", u: 3, g: "" }], pa: "", pu: "", cw: "", cwMax: 40, target: 50 };
  }
  function gpaCalc(d) {
    let su = 0, sg = 0;
    d.rows.forEach((r) => { const g = num(r.g), u = num(r.u); if (isFinite(g) && isFinite(u) && u > 0 && g >= 0 && g <= 100) { su += u; sg += g * u; } });
    const sem = su ? sg / su : NaN;
    const pa = num(d.pa), pu = num(d.pu);
    const cum = isFinite(sem) && isFinite(pa) && isFinite(pu) && pu > 0 ? (sg + pa * pu) / (su + pu) : NaN;
    return { sem, cum, units: su };
  }
  function openGpa(tabName) {
    _hap();
    const d = gpaData();
    let mode = tabName === "final" ? "final" : "avg";
    sheet(`<span style="display:inline-flex;align-items:center;gap:6px">🎓 حاسبة المعدل</span>`, `<div class="cv3" id="cv3gpa"></div>`, (el) => {
      const box = el.querySelector("#cv3gpa");
      const draw = () => {
        const seg = `<div class="seg"><button data-m="avg" class="${mode === "avg" ? "on" : ""}">المعدل</button><button data-m="final" class="${mode === "final" ? "on" : ""}">شگد أحتاج بالنهائي</button></div>`;
        if (mode === "avg") {
          box.innerHTML = seg + `<div class="cv3sum" id="cv3s"></div>
            <div class="cv3rows"><div class="cv3row hd"><span>المادة</span><span style="text-align:center">الوحدات</span><span style="text-align:center">الدرجة</span><span></span></div>
            ${d.rows.map((r, i) => `<div class="cv3row" data-i="${i}"><input data-k="n" value="${_esc(r.n)}" placeholder="اسم المادة" maxlength="60"><input data-k="u" type="text" dir="ltr" data-num="1" inputmode="decimal" min="0" max="20" value="${_esc(r.u)}"><input data-k="g" type="text" dir="ltr" data-num="1" inputmode="decimal" min="0" max="100" value="${_esc(r.g)}" placeholder="—"><button class="cv3x" data-del="${i}" aria-label="حذف المادة">✕</button></div>`).join("")}</div>
            <button class="cv3add" id="cv3add">＋ أضف مادة</button>
            <span class="cv3lab">المعدل التراكمي (اختياري): معدلك السابق وعدد وحداته</span>
            <div class="cv3two"><input id="cv3pa" type="text" dir="ltr" data-num="1" inputmode="decimal" placeholder="المعدل السابق مثلاً 78.5" value="${_esc(d.pa)}"><input id="cv3pu" type="text" dir="ltr" data-num="1" inputmode="decimal" placeholder="وحداته مثلاً 36" value="${_esc(d.pu)}"></div>
            ${GPA_HOW}${GPA_DISC}`;
          const sum = () => {
            const c = gpaCalc(d), s = box.querySelector("#cv3s");
            if (!isFinite(c.sem)) { s.innerHTML = `<div class="cv3ring" style="--p:0"><span><b>—</b><small>معدلك</small></span></div><div class="cv3st"><b>اكتب درجاتك</b><small>حط درجة كل مادة من 100 وعدد وحداتها، والمعدل يطلع فوراً</small></div>`; return; }
            const [gt, cls] = grade(c.sem), col = cls === "ok" ? "#3ecf8e" : cls === "warn" ? "#f5a524" : "#f05252";
            s.innerHTML = `<div class="cv3ring" style="--p:${Math.max(0, Math.min(100, c.sem)).toFixed(1)};--c:${col}"><span><b>${r1(c.sem)}</b><small>الفصلي</small></span></div>
              <div class="cv3st"><b style="color:${col}">${gt}</b><small>${c.units} وحدة محسوبة${isFinite(c.cum) ? ` • التراكمي <b style="display:inline;font-size:inherit;color:var(--text)">${r1(c.cum)}</b> (${grade(c.cum)[0]})` : ""}</small></div>`;
          };
          sum();
          const flag = (inp) => { const v = num(inp.value), lim = inp.dataset.k === "g" ? 100 : 20; inp.classList.toggle("cv3bad", inp.dataset.k !== "n" && inp.value.trim() !== "" && !(isFinite(v) && v >= 0 && v <= lim)); };
          box.querySelectorAll(".cv3row[data-i] input").forEach((inp) => { flag(inp); inp.addEventListener("input", () => {
            const i = +inp.closest(".cv3row").dataset.i; d.rows[i][inp.dataset.k] = inp.value; save(GK, d); flag(inp); sum();
          }); });
          box.querySelectorAll("[data-del]").forEach((b) => b.onclick = () => { _hap(); d.rows.splice(+b.dataset.del, 1); if (!d.rows.length) d.rows.push({ n: "", u: 3, g: "" }); save(GK, d); draw(); });
          box.querySelector("#cv3add").onclick = () => { _hap(); d.rows.push({ n: "", u: 3, g: "" }); save(GK, d); draw(); const ins = box.querySelectorAll('.cv3row[data-i] input[data-k="n"]'); ins[ins.length - 1].focus(); };
          ["pa", "pu"].forEach((k) => box.querySelector("#cv3" + k).addEventListener("input", (e) => { d[k] = e.target.value; save(GK, d); sum(); }));
        } else {
          box.innerHTML = seg + `<span class="cv3lab">درجة السعي (الامتحانات الشهرية والواجبات)</span>
            <div class="cv3two"><input id="cv3cw" type="text" dir="ltr" data-num="1" inputmode="decimal" placeholder="درجتك مثلاً 28" value="${_esc(d.cw)}"><input id="cv3cwm" type="text" dir="ltr" data-num="1" inputmode="decimal" placeholder="من كم؟" value="${_esc(d.cwMax)}"></div>
            <span class="cv3lab">هدفك بالمادة (من 100)</span>
            <div class="seg" id="cv3tg">${[50, 60, 70, 80, 90].map((t) => `<button data-t="${t}" class="${+d.target === t ? "on" : ""}">${t === 50 ? "نجاح" : t}</button>`).join("")}</div>
            <div id="cv3out"></div>
            <details class="cv3how"><summary>شلون ينحسب؟</summary><div>
              <p>درجة المادة من 100 = <b>السعي</b> (الشهري والواجبات والعملي) + <b>النهائي</b>. درجة النهائي القصوى = 100 − درجة السعي القصوى (مثلاً سعي من 40 يعني نهائي من 60).</p>
              <p>اللي تحتاجه بالنهائي = هدفك − سعيك. مثلاً سعيك 28 من 40 وهدفك النجاح (50): تحتاج 22 من 60 بالنهائي.</p>
              <p>إذا مادتك مقسومة بشكل ثاني (مثلاً 30 سعي و70 نهائي) غيّر «من كم؟». وبعض المواد تشترط حد أدنى بالنهائي نفسه، اسأل أستاذ المادة.</p></div></details>
            ${GPA_DISC}`;
          const out = () => {
            const cw = num(d.cw), cwm = num(d.cwMax), tg = num(d.target), o = box.querySelector("#cv3out");
            if (isFinite(cw) && isFinite(cwm) && cwm > 0 && cw > cwm) { o.innerHTML = `<div class="cv3res bad"><b>!</b><small>درجة السعي (${_esc(r1(cw))}) أكبر من «من كم؟» (${_esc(r1(cwm))})، تأكد منها</small></div>`; return; }
            if (!isFinite(cw) || !isFinite(cwm) || cwm <= 0 || cwm >= 100 || cw < 0) { o.innerHTML = `<div class="cv3res"><b>—</b><small>اكتب درجة سعيك ومن كم</small></div>`; return; }
            const fm = 100 - cwm, need = tg - cw, goal = tg === 50 ? "للنجاح" : `لـ ${tg}`;
            let cls, big, txt;
            if (need <= 0) { cls = "ok"; big = "0"; txt = `وصلت ${goal} من السعي وحده 🎉 بس لا تتهاون بالنهائي`; }
            else if (need > fm) { cls = "bad"; big = `${r1(need)} / ${fm}`; txt = `حتى لو جبت الكاملة بالنهائي ما توصل ${goal}. أعلى شي توصله: ${r1(cw + fm)}`; }
            else { const pct = need / fm * 100; cls = pct <= 60 ? "ok" : "warn"; big = `${r1(need)} / ${fm}`; txt = `تحتاج ${Math.round(pct)}% من درجة النهائي حتى توصل ${goal}`; }
            o.innerHTML = `<div class="cv3res ${cls}"><b>${big}</b><small>${txt}</small></div>`;
          };
          out();
          box.querySelector("#cv3cw").addEventListener("input", (e) => { d.cw = e.target.value; save(GK, d); out(); });
          box.querySelector("#cv3cwm").addEventListener("input", (e) => { d.cwMax = e.target.value; save(GK, d); out(); });
          box.querySelectorAll("#cv3tg [data-t]").forEach((b) => b.onclick = () => { _hap(); d.target = +b.dataset.t; save(GK, d); box.querySelectorAll("#cv3tg [data-t]").forEach((x) => x.classList.toggle("on", x === b)); out(); });
        }
        box.querySelectorAll(".seg [data-m]").forEach((b) => b.onclick = () => { _hap(); mode = b.dataset.m; draw(); });
      };
      draw();
    });
  }

  // ───────── غياباتي (نظام بولونيا، الغياب بالساعات) ─────────
  // حسب تعليمات الغياب لنظام بولونيا مثل ما نشرها القسم، والغياب ينحسب بالساعات:
  //  • أي غياب = تنبيه (ماكو غياب «بلا تنبيه»؛ إذا الكشف ما بيه تنبيه فهذا لأن ما انكتب، مو لأنه ما محسوب)
  //  • إنذار نهائي لما يوصل ساعات المادة بأسبوعين (≈14%)
  //  • إذا تجاوز ساعات الأسبوعين يعد راسب بالغياب بالمادة ويعيدها دوام وامتحان، ويكمل باقي مواده
  const AK = "cv3.att2";
  const RANK = { none: 0, warn: 2, final: 3, fail: 4 };
  const half = (x) => Math.round(x * 2) / 2;
  function attStatus(h, W) {
    W = +W > 0 ? +W : 2; h = Math.max(0, +h || 0);
    const lim = 2 * W;
    const lv = h > lim ? "fail" : h >= lim ? "final" : h > 0 ? "warn" : "none";
    return { h, W, lim, lv, weeks: h / W };
  }
  window.cv3AttStatus = attStatus;
  const durH = (r) => { const p = (s) => { const m = String(s || "").match(/^(\d{1,2}):(\d{2})/); return m ? +m[1] * 60 + +m[2] : NaN; }; const d = (p(r.end_time) - p(r.start_time)) / 60; return isFinite(d) && d > 0 && d <= 8 ? d : 2; };
  function attCourses(d) {
    const g = S.grp, rows = (S.tt || []).filter((r) => r && r.course && r.status !== "rejected" && !r.replaces);
    const m = new Map();
    rows.forEach((r) => {
      const gs = Array.isArray(r.groups) && r.groups.length ? r.groups : ["*"];
      if (g && !gs.includes(g) && !gs.includes("*")) return;
      const k = r.course.trim(), h = durH(r);
      if (!m.has(k)) m.set(k, { by: {}, durs: [] });
      const o = m.get(k); o.durs.push(h);
      (g ? [g] : gs).forEach((x) => { o.by[x] = (o.by[x] || 0) + h; });
    });
    let list = [...m.entries()].map(([name, o]) => {
      // بدون كروب: ناخذ أكبر مجموع ساعات بين الكروبات (كلهم نفس الشي بجدولنا)
      const star = o.by["*"] || 0, gk = Object.keys(o.by).filter((x) => x !== "*");
      const auto = half(gk.length ? Math.max(...gk.map((x) => o.by[x])) + star : star) || 2;
      const cnt = {}; o.durs.forEach((x) => { const y = half(x); cnt[y] = (cnt[y] || 0) + 1; });
      const step = +Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0] || 2;
      return { key: "tt:" + name, name, auto, step };
    });
    if (!list.length) list = (S.subjects || []).map((s) => ({ key: "sb:" + s.id, name: (s.icon ? s.icon + " " : "") + s.name, auto: 2, step: 2, guess: true }));
    list.forEach((c) => { const o = d && d.w && +d.w[c.key]; c.W = o > 0 ? o : c.auto; c.custom = o > 0; });
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }
  function attState() { const d = load(AK, null); if (!d || !d.h) return { h: {}, w: {} }; return Object.assign({ w: {} }, d); }
  const attOf = (d, c) => attStatus(+d.h[c.key] || 0, c.W);
  function attWorst() {
    const d = attState(); let w = null;
    attCourses(d).forEach((c) => { const i = attOf(d, c); if (i.h && (!w || i.h / i.lim > w.i.h / w.i.lim)) w = { c, i }; });
    return w;
  }
  const hrs = (x) => { x = r1(x); return x === 1 ? "ساعة" : x === 2 ? "ساعتين" : x >= 3 && x <= 10 && x % 1 === 0 ? `${x} ساعات` : `${x} ساعة`; };
  const wks = (x) => { x = r1(x); return { 0.5: "نص أسبوع", 1: "أسبوع", 1.5: "أسبوع ونص", 2: "أسبوعين", 2.5: "أسبوعين ونص" }[x] || (x >= 3 && x <= 10 && x % 1 === 0 ? `${x} أسابيع` : `${x} أسبوع`); };
  function attLabel(i) {
    if (i.lv === "none") return "ما غايب ولا ساعة 👏";
    if (i.lv === "warn") return `⚠️ تنبيه. باقيلك ${hrs(i.lim - i.h)} على الإنذار النهائي`;
    if (i.lv === "final") return `⛔ إنذار نهائي. أي غياب بعد = رسوب بالمادة`;
    return `❌ تجاوزت الحد، وحسب التعليمات تنحسب راسب بالغياب بهالمادة. راجع رئاسة القسم والمقرر`;
  }
  const DISC = `<div class="cv3disc"><b>⚠️ للمساعدة بس، مو حساب رسمي</b>
    هذا العداد تقديري وممكن يطلع غلط (مثلاً إذا تغيّر الجدول، أو القسم حسب حالة بطريقة ثانية). لا تعتمد عليه بقرار.
    المرجع الوحيد هو سجل الغيابات الرسمي بالسكرتارية، والقرار لرئاسة القسم والمقرر.
    التطبيق والقائمين عليه مو مسؤولين عن أي نتيجة تترتب على استخدامه.</div>`;
  const HOW = `<details class="cv3how"><summary>شلون ينحسب الغياب؟ (نظام بولونيا)</summary><div>
    <p><b>الغياب ينحسب بالساعات، مو بعدد المحاضرات.</b> كل محاضرة تغيبها تنحسب بعدد ساعاتها، وأغلب محاضراتنا ساعتين.</p>
    <p><b>ساعات المادة بالأسبوع</b> = مجموع ساعاتها بأسبوع واحد (نظري + عملي). مثلاً مادة بيها نظري ساعتين وعملي ساعتين = 4 ساعات بالأسبوع.</p>
    <ul>
      <li><b>أي غياب = تنبيه</b>، من أول محاضرة. ماكو غياب «بلا تنبيه»: إذا الدكتور ما كتب تنبيه بالكشف فالغياب بعده محسوب عليك وممكن ينكتب بأي وقت.</li>
      <li>لما يوصل غيابك <b>ساعات أسبوعين</b> (تقريباً 14%): <b>إنذار نهائي</b>.</li>
      <li>إذا <b>تجاوزت</b> ساعات الأسبوعين: تنحسب <b>راسب بالغياب</b> بهاي المادة، وتعيدها دوام وامتحان. باقي موادك تكملها وتمتحن بيها عادي.</li>
    </ul>
    <p><b>مثال:</b> مادة 4 ساعات بالأسبوع (نظري ساعتين + عملي ساعتين): أول غياب (ساعتين) = تنبيه، والإنذار النهائي عند 8 ساعات، وإذا صار 10 تنحسب راسب.</p>
    <p><b>مثال ثاني:</b> مادة ساعتين بالأسبوع: أول غياب (ساعتين) = تنبيه، والإنذار النهائي عند 4، والرسوب عند 6.</p>
    <p class="cv3note" style="margin:6px 0 0">ساعات كل مادة ناخذها من الجدول بالتطبيق، وتگدر تعدّلها من «ساعات المواد» جوه. أي تفصيل ثاني يرجع لرئاسة القسم والمقرر.</p></div></details>`;
  function openAtt() {
    _hap();
    const d = attState();
    sheet(`<span style="display:inline-flex;align-items:center;gap:6px">📋 غياباتي</span>`, `<div class="cv3" id="cv3att"></div>`, (el) => {
      const box = el.querySelector("#cv3att");
      let hoursOpen = false;
      const draw = () => {
        const list = attCourses(d), guess = list.some((c) => c.guess);
        box.innerHTML = DISC + HOW
          + (S.grp ? "" : `<p class="cv3note" style="margin:0 2px 10px">${guess ? "ما لگينا جدول، فحطينا ساعتين بالأسبوع لكل مادة. عدّلها من «ساعات المواد» تحت." : "ما مختار كروب، فالساعات من الجدول العام. اختار كروبك من الإعدادات حتى تكون أدق."}</p>`)
          + `<div class="cv3att">${list.map((c) => { const i = attOf(d, c), cls = i.lv === "warn" ? "warn" : i.lv === "final" ? "bad" : i.lv === "fail" ? "bad fail" : "";
            return `<div class="cv3a ${cls}" data-k="${_esc(c.key)}"><div class="top"><div class="nm"><b dir="auto">${_esc(c.name)}</b><small>${hrs(c.W)} بالأسبوع${c.custom ? " (معدّلة)" : ""}${c.step !== 2 ? ` • المحاضرة ${hrs(c.step)}` : ""}</small></div>
            <div class="ctr"><button data-d="-1" aria-label="نقّص غياب محاضرة">−</button><output><b>${r1(i.h)}</b><small>من ${r1(i.lim)} س</small></output><button class="plus" data-d="1" aria-label="زيد غياب محاضرة">+</button></div></div>
            <div class="bar"><i style="width:${Math.min(100, i.h / i.lim * 100).toFixed(1)}%"></i></div>
            <div class="lbl"><span>${attLabel(i)}</span><span>${i.h ? `= ${wks(i.weeks)}` : ""}</span></div></div>`; }).join("")}</div>
          <details class="cv3how" id="cv3hrs"${hoursOpen ? " open" : ""}><summary>ساعات المواد بالأسبوع (إذا الجدول غلط)</summary><div class="cv3hrs">
            ${list.map((c) => `<label><span dir="auto">${_esc(c.name)}</span><input data-w="${_esc(c.key)}" type="text" dir="ltr" data-num="1" inputmode="decimal" placeholder="${r1(c.auto)}" value="${c.custom ? _esc(r1(c.W)) : ""}"></label>`).join("")}
            <p class="cv3note" style="margin:6px 0 0">اتركها فارغة حتى تنحسب من الجدول (${S.grp ? `كروب ${_esc(S.grp)}` : "الجدول العام"}).</p></div></details>
          <p class="cv3note">كل ضغطة + تزيد غياب محاضرة وحدة بساعاتها (ساعتين إلا إذا مكتوب غير هيچ). العداد ينحفظ بجهازك بس، وما يوصل لأي أحد.</p>`;
        box.querySelector("#cv3hrs").addEventListener("toggle", (e) => { hoursOpen = e.target.open; });
        box.querySelectorAll(".cv3a [data-d]").forEach((b) => b.onclick = () => {
          const card = b.closest(".cv3a"), k = card.dataset.k, c = list.find((x) => x.key === k); if (!c) return;
          const before = attOf(d, c);
          const v = half(Math.max(0, (+d.h[k] || 0) + +b.dataset.d * c.step)); if (v) d.h[k] = v; else delete d.h[k];
          save(AK, d); _hap();
          const i = attOf(d, c);
          if (+b.dataset.d > 0 && RANK[i.lv] > RANK[before.lv]) {
            if (i.lv === "fail") _toast(`❌ ${c.name}: تجاوزت حد الغياب. راجع رئاسة القسم والمقرر`);
            else if (i.lv === "final") _toast(`⛔ ${c.name}: إنذار نهائي! أي غياب بعد = رسوب بالمادة`);
            else if (i.lv === "warn") _toast(`⚠️ ${c.name}: انحسب عليك تنبيه. باقيلك ${hrs(i.lim - i.h)} على الإنذار النهائي`);
          }
          draw();
          const nc = box.querySelector(`.cv3a[data-k="${CSS.escape(k)}"]`); if (nc && RANK[i.lv] >= 2 && +b.dataset.d > 0) { nc.classList.add("shake"); setTimeout(() => nc.classList.remove("shake"), 420); }
        });
        box.querySelectorAll("[data-w]").forEach((inp) => inp.addEventListener("change", () => {
          const k = inp.dataset.w, v = num(inp.value);
          if (inp.value.trim() === "") delete d.w[k]; else if (v > 0 && v <= 30) d.w[k] = half(v); else { inp.classList.add("cv3bad"); return; }
          save(AK, d); draw();
        }));
      };
      draw();
    });
  }

  // ───────── بطاقة «أدوات الطالب» بالرئيسية ─────────
  function toolsHTML() {
    const c = gpaCalc(gpaData()), w = attWorst();
    const gT = isFinite(c.sem) ? `<span class="cv3big ${grade(c.sem)[1]}">${r1(c.sem)}</span><small>${grade(c.sem)[0]}${isFinite(c.cum) ? ` • تراكمي ${r1(c.cum)}` : ""}</small>` : `<small>احسب معدلك، وشگد تحتاج بالنهائي حتى تنجح</small>`;
    const aT = w ? `<span class="cv3big ${w.i.lv === "warn" ? "warn" : w.i.lv === "final" || w.i.lv === "fail" ? "bad" : "ok"}">${r1(w.i.h)}/${r1(w.i.lim)} س</span><small dir="auto">${_esc(w.c.name.length > 22 ? w.c.name.slice(0, 21) + "…" : w.c.name)}</small>` : `<small>عدّاد غياب بالساعات حسب نظام بولونيا، ينبهك قبل الإنذار</small>`;
    return `<section id="cv3tools"><div class="cv3h">أدوات الطالب</div><div class="cv3g">
      <button type="button" class="cv3tile" id="cv3t1"><span class="cv3i">🎓</span><b>حاسبة المعدل</b>${gT}</button>
      <button type="button" class="cv3tile" id="cv3t2"><span class="cv3i">📋</span><b>غياباتي</b>${aT}</button>
      <button type="button" class="cv3tile" id="cv3t3"><span class="cv3i">📨</span><b>طلب رسمي <span class="cv3soon">قيد التطوير</span></b><small>كتاب تأييد أو استفسار للقسم، وتابع حالته</small></button>
      <button type="button" class="cv3tile" id="cv3t4"><span class="cv3i">❓</span><b>أسئلة شائعة <span class="cv3soon">قيد التطوير</span></b><small>جواب أغلب الأسئلة بسرعة</small></button>
      <button type="button" class="cv3tile" id="cv3t5" style="grid-column:1/-1"><span class="cv3i">📮</span><b>صندوق المقترحات</b><small>اكتب مقترح أو شكوى للقسم بدون اسمك، وشوف ردود القسم</small></button></div></section>`;
  }

  // ───────── صندوق المقترحات (بدون أسماء) — دالة السيرفر dept ─────────
  async function deptApi(action, payload) {
    const r = await fetch(`${SUPABASE_URL}/functions/v1/dept`, { method: "POST", headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
      body: JSON.stringify({ action, payload, initData: tg && inTG ? tg.initData : "", webToken: inTG ? undefined : WEBTOK || undefined }) });
    const j = await r.json().catch(() => ({ error: "خطأ في الاتصال" }));
    if (!r.ok || j.error) throw new Error(j.error || "خطأ");
    return j;
  }
  const SUG_CATS = ["عام", "الجدول", "القاعات", "المواد", "التطبيق"];
  function openSug() {
    _hap();
    let cat = "عام";
    sheet(`<span style="display:inline-flex;align-items:center;gap:6px">📮 صندوق المقترحات</span>`, `<div class="cv3" id="cv3sug">
        <p style="margin:0 0 10px;color:var(--hint);font-size:13px;line-height:1.7">مقترحك يوصل لإدارة القسم <b>بدون اسمك</b>، وما أحد يعرف منو كتبه. إذا ردّوا، الرد يطلع هنا للكل.</p>
        <div class="cv3chips" id="sgc" style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px">${SUG_CATS.map((c, i) => `<button type="button" class="cv3chip${i ? "" : " on"}" data-c="${c}" style="border:1px solid var(--line);background:${i ? "transparent" : "var(--gold-soft,rgba(167,139,250,.15))"};color:var(--text);border-radius:99px;padding:7px 12px;font:inherit;font-size:13px">${c}</button>`).join("")}</div>
        <textarea id="sgt" class="f" dir="auto" maxlength="1500" placeholder="اكتب مقترحك أو ملاحظتك…" style="width:100%;min-height:110px;border-radius:12px;padding:10px;border:1px solid var(--line);background:var(--bg2,transparent);color:var(--text);font:inherit"></textarea>
        <button type="button" class="btn" id="sgs" style="width:100%;margin-top:10px">إرسال بدون اسم</button>
        <div style="margin:18px 0 8px;font-weight:700">ردود القسم</div><div id="sgl" style="color:var(--hint);font-size:13px">يحمّل…</div></div>`, (el) => {
      el.querySelectorAll("#sgc [data-c]").forEach((b) => b.onclick = () => { cat = b.dataset.c; el.querySelectorAll("#sgc [data-c]").forEach((x) => { const on = x === b; x.classList.toggle("on", on); x.style.background = on ? "var(--gold-soft,rgba(167,139,250,.15))" : "transparent"; }); });
      el.querySelector("#sgs").onclick = async () => {
        const t = el.querySelector("#sgt").value.trim(); if (t.length < 5) return toast("اكتب مقترحك بشكل أوضح");
        const b = el.querySelector("#sgs"); b.disabled = true; b.textContent = "يرسل…";
        try { await deptApi("sug_send", { body: t, cat }); el.querySelector("#sgt").value = ""; toast("✅ وصل مقترحك للقسم بدون اسمك"); }
        catch (e) { toast("❌ " + e.message); }
        b.disabled = false; b.textContent = "إرسال بدون اسم";
      };
      deptApi("sug_public").then((r) => { const L = r.items || [], box = el.querySelector("#sgl"); if (!box) return;
        box.innerHTML = L.length ? L.map((x) => `<div style="border:1px solid var(--line);border-radius:14px;padding:12px;margin-bottom:8px"><div style="font-size:12px;color:var(--hint);margin-bottom:4px">${_esc(x.cat || "عام")}</div><div dir="auto" style="color:var(--text);line-height:1.7">${_esc(x.body)}</div><div dir="auto" style="margin-top:8px;padding-top:8px;border-top:1px dashed var(--line);line-height:1.7"><b>ردّ القسم:</b> ${_esc(x.reply)}</div></div>`).join("") : "ماكو ردود لحد هسه.";
      }).catch(() => { const box = el.querySelector("#sgl"); if (box) box.textContent = "ما گدرنا نحمّل الردود."; });
    });
  }

  // ───────── طلب رسمي + طلباتي (يوصل لمكتب القسم) ─────────
  const NOT_READY = /طلب غير معروف|unknown action|not implemented/i;
  // ميزات مكتب القسم بدالة منفصلة (office) — نفس مصادقة api
  async function offApi(action, payload) {
    const r = await fetch(`${SUPABASE_URL}/functions/v1/office`, { method: "POST", headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
      body: JSON.stringify({ action, payload, initData: tg && inTG ? tg.initData : "", webToken: inTG ? undefined : WEBTOK || undefined }) });
    const j = await r.json().catch(() => ({ error: "خطأ في الاتصال" }));
    if (!r.ok || j.error) throw new Error(j.error || "خطأ");
    return j;
  }
  const SOON = `<span class="cv3soon">قريباً</span>`;
  const REQ_T = { endorsement: "📄 كتاب تأييد", inquiry: "❔ استفسار", other: "📝 أخرى" };
  const REQ_ST = { new: ["وصل للقسم", ""], received: ["استلمنا", "rc"], in_progress: ["قيد الإنجاز", "warn"], ready: ["جاهز ✓", "ok"], rejected: ["مرفوض", "bad"] };
  const fmtD = (iso) => { try { const d = new Date(iso); return `${d.getDate()}/${d.getMonth() + 1} • ${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")} ${d.getHours() >= 12 ? "م" : "ص"}`; } catch (e) { return ""; } };
  function openReq(tabName) {
    _hap();
    let mode = tabName === "mine" ? "mine" : "new", type = "endorsement", ready = null, mine = null;
    sheet(`<span style="display:inline-flex;align-items:center;gap:6px">📨 طلب رسمي</span>`, `<div class="cv3" id="cv3req"></div>`, (el) => {
      const box = el.querySelector("#cv3req");
      const load = async () => {
        try { const r = await offApi("req_mine"); mine = r.requests || []; ready = true; }
        catch (e) { mine = []; ready = NOT_READY.test(e.message) ? false : e.message; }
        draw();
      };
      const draw = () => {
        const seg = `<div class="seg"><button data-m="new" class="${mode === "new" ? "on" : ""}">طلب جديد</button><button data-m="mine" class="${mode === "mine" ? "on" : ""}">طلباتي${mine && mine.length ? ` (${mine.length})` : ""}</button></div>`;
        const soonBox = ready === false ? `<div class="cv3disc"><b>🚧 ${SOON} الطلبات الرسمية</b>هالميزة تشتغل أول ما يجهز تحديث السيرفر. لحد ذاك راجع السكرتارية مباشرة.</div>` : typeof ready === "string" ? `<div class="cv3disc"><b>تعذّر الاتصال</b>${_esc(ready)}</div>` : "";
        if (mode === "new") {
          box.innerHTML = seg + soonBox + `<span class="cv3lab">نوع الطلب</span>
            <div class="seg" id="cv3rt">${Object.entries(REQ_T).map(([k, v]) => `<button data-t="${k}" class="${type === k ? "on" : ""}">${v}</button>`).join("")}</div>
            <span class="cv3lab">التفاصيل</span>
            <textarea id="cv3rb" class="cv3ta" dir="auto" maxlength="1000" placeholder="${type === "endorsement" ? "مثال: كتاب تأييد استمرار بالدوام إلى دائرة الجوازات" : type === "inquiry" ? "اكتب سؤالك للقسم بوضوح" : "اكتب طلبك"}"></textarea>
            <button class="btn" id="cv3rs"${ready === true ? "" : " disabled"}>${ready === null ? "يتأكد…" : "إرسال للقسم"}</button>
            <p class="cv3note">يوصل طلبك لمكتب القسم باسمك وكروبك، وتتابع حالته من «طلباتي». الطلبات الرسمية بس، مو للدردشة.</p>`;
          box.querySelectorAll("#cv3rt [data-t]").forEach((b) => b.onclick = () => { _hap(); const v = box.querySelector("#cv3rb").value; type = b.dataset.t; draw(); box.querySelector("#cv3rb").value = v; });
          const send = box.querySelector("#cv3rs");
          send.onclick = async () => {
            const body = box.querySelector("#cv3rb").value.trim();
            if (body.length < 5) return _toast("اكتب تفاصيل الطلب");
            send.disabled = true; send.textContent = "يرسل…";
            try { await offApi("req_create", { type, body }); _toast("وصل طلبك للقسم ✅"); mode = "mine"; await load(); }
            catch (e) { send.disabled = false; send.textContent = "إرسال للقسم"; _toast(NOT_READY.test(e.message) ? "الطلبات الرسمية قريباً 🚧" : "❌ " + e.message); }
          };
        } else {
          box.innerHTML = seg + soonBox + (mine && mine.length ? `<div class="cv3reqs">${mine.slice().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).map((r) => { const st = REQ_ST[r.status] || [_esc(r.status), ""];
            return `<div class="cv3rq"><div class="top"><b>${REQ_T[r.type] || _esc(r.type)}</b><span class="cv3st ${st[1]}">${st[0]}</span></div>
              <div class="bd" dir="auto">${_esc(r.body)}</div>${r.note ? `<div class="nt" dir="auto">📝 ${_esc(r.note)}</div>` : ""}<small>${r.created_at ? fmtD(r.created_at) : ""}</small></div>`; }).join("")}</div>`
            : `<p class="cv3note" style="text-align:center;margin:20px 0">${ready === null ? "يحمّل…" : "ما عندك طلبات بعد"}</p>`);
        }
        box.querySelectorAll(".seg [data-m]").forEach((b) => b.onclick = () => { _hap(); mode = b.dataset.m; draw(); });
      };
      draw(); load();
    });
  }

  // ───────── أسئلة شائعة (المكتب يكتبها، والطالب يدوّر بيها) ─────────
  const norm = (s) => String(s || "").toLowerCase().replace(/[ً-ْـ]/g, "").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").trim();
  function openFaq() {
    _hap();
    sheet(`<span style="display:inline-flex;align-items:center;gap:6px">❓ أسئلة شائعة</span>`, `<div class="cv3" id="cv3faq"><p class="cv3note" style="text-align:center">يحمّل…</p></div>`, async (el) => {
      const box = el.querySelector("#cv3faq");
      let F = [], soon = false;
      try { F = await rest("faq", "select=*&order=id.asc"); } catch (e) { soon = true; }
      let q = "";
      box.innerHTML = (soon ? `<div class="cv3disc"><b>🚧 ${SOON}</b>الأسئلة الشائعة يكتبها مكتب القسم، وتنزل هنا أول ما تجهز.</div>` : "")
        + `<input id="cv3fq" class="cv3srch" type="search" dir="auto" placeholder="🔎 دوّر بسؤالك…" autocomplete="off"><div id="cv3fl"></div>`;
      const list = box.querySelector("#cv3fl");
      const draw = () => {
        const nq = norm(q), L = F.filter((f) => !nq || norm(f.q + " " + f.a).includes(nq));
        list.innerHTML = L.length ? L.map((f) => `<details class="cv3how"><summary dir="auto">${_esc(f.q)}</summary><div dir="auto" style="white-space:pre-wrap">${_esc(f.a)}</div></details>`).join("")
          : `<p class="cv3note" style="text-align:center">${soon ? "" : q ? "ماكو سؤال يطابق بحثك. جرّب «طلب رسمي» وتسأل القسم مباشرة." : "ماكو أسئلة بعد"}</p>`;
      };
      box.querySelector("#cv3fq").addEventListener("input", (e) => { q = e.target.value; draw(); });
      draw();
    });
  }
  function inject() {
    try {
      if (S.tab !== "home" || S.subject || S.chatRoom || (S.query && String(S.query).trim())) return;
      const app = document.getElementById("app"); if (!app || app.querySelector("#cv3tools")) return;
      const anchor = app.querySelector(".hmday") || app.querySelector(".hmtools") || app.querySelector("header");
      if (!anchor) return;
      anchor.insertAdjacentHTML("afterend", toolsHTML());
      app.querySelector("#cv3t1").onclick = () => openGpa();
      app.querySelector("#cv3t2").onclick = () => openAtt();
      app.querySelector("#cv3t3").onclick = () => openReq();
      app.querySelector("#cv3t4").onclick = () => openFaq();
      app.querySelector("#cv3t5").onclick = () => openSug();
    } catch (e) {}
  }
  const _r = render; render = function () { const out = _r.apply(this, arguments); inject(); return out; };
  // نحدّث أرقام البطاقة لما تنسد النافذة
  document.addEventListener("click", (e) => { if (e.target.closest && e.target.closest(".sheet-bg") && document.getElementById("cv3tools")) setTimeout(() => { const t = document.getElementById("cv3tools"); if (t && !document.querySelector(".cv3")) { t.remove(); inject(); } }, 60); }, true);
  window.openGpaCalc = openGpa; window.openAttendance = openAtt; window.openOfficialRequest = openReq; window.openFaq = openFaq;

  // ───────── اختصارات الكيبورد (للحاسبة) ─────────
  const typing = (t) => !!(t && t.closest && t.closest("input,textarea,select,[contenteditable=true],[contenteditable=''],[contenteditable=plaintext-only]"));
  const keysSheet = () => {
    const tabs = (typeof navTabs === "function" ? navTabs() : []).slice(0, 9);
    sheet("⌨️ اختصارات الكيبورد", `<div class="cv3"><div class="cv3keys">
      <div><span>بحث شامل</span><kbd>Ctrl + K</kbd></div><div><span>بحث شامل</span><kbd>/</kbd></div>
      ${tabs.map((t, i) => `<div><span>${_esc(t[2])}</span><kbd>${i + 1}</kbd></div>`).join("")}
      <div><span>حاسبة المعدل</span><kbd>G</kbd></div><div><span>غياباتي</span><kbd>A</kbd></div>
      <div><span>سد النافذة</span><kbd>Esc</kbd></div><div><span>هالقائمة</span><kbd>?</kbd></div></div></div>`);
  };
  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.isComposing) return;
    const sh = document.querySelector(".sheet-bg");
    if (e.key === "Escape" && sh) { const x = sh.querySelector("[data-x]"); if (x) { x.click(); e.preventDefault(); } return; }
    if ((e.ctrlKey || e.metaKey) && (e.key === "k" || e.key === "K")) { e.preventDefault(); if (typeof openGlobalSearch === "function") openGlobalSearch(); return; }
    // لا نشتغل إذا أكو أي نافذة أو طبقة فوق الشاشة (بوابة التسجيل، وضع التركيز، أي dialog)
    if (e.ctrlKey || e.metaKey || e.altKey || typing(e.target) || sh || document.querySelector('#wgate,#zenOv,#tourLayer,[aria-modal="true"],dialog[open]')) return;
    if (e.key === "/") { e.preventDefault(); if (typeof openGlobalSearch === "function") openGlobalSearch(); return; }
    if (e.key === "?") { e.preventDefault(); keysSheet(); return; }
    if (e.key === "g" || e.key === "G" || e.key === "ل") { e.preventDefault(); openGpa(); return; }
    if (e.key === "a" || e.key === "A" || e.key === "ش") { e.preventDefault(); openAtt(); return; }
    if (/^[1-9]$/.test(e.key) && typeof navTabs === "function" && typeof switchTab === "function") {
      const t = navTabs()[+e.key - 1]; if (t) { e.preventDefault(); switchTab(t[0]); }
    }
  });
  window.openKeyboardHelp = keysSheet;

  // ───────── «شنو الجديد بالتطبيق»: كل إضافات البوصلة 3.0 وشلون تستخدمها ─────────
  // (الطالب القديم تطلعله الجولة على الجديد بس مرة وحدة؛ هنا يرجعلها بأي وقت مع شرح أطول وزر يفتح كل أداة)
  const isPC = () => !!(window.matchMedia && matchMedia("(hover: hover) and (pointer: fine)").matches);
  const call = (name, ...a) => () => { const f = window[name]; if (typeof f === "function") f(...a); };
  const NEW3 = [
    ["📝", "ورقتي السريعة", "زر «ورقتي» فوق بكل الصفحات: اكتب مهمة واضغط +، أشّر عليها لما تخلصها، واكتب ملاحظاتك بالمربع اللي تحت وتنحفظ وحدها. كلها بجهازك بس.", call("openScratchpad")],
    ["🔍", "بحث شامل بفلاتر وتظليل", "زر «بحث» فوق: اكتب أي كلمة، والنتائج تطلع من المواد والمحاضرات والمصطلحات والامتحانات والإعلانات والمحادثات، وتگدر تفلترها حسب النوع، والكلمة تطلع متظللة.", call("openGlobalSearch")],
    ["📑", "ملخص المادة بصفحة + PDF", "اختار المادة وتطلعلك كل محاضراتها بصفحة وحدة: الزبدة والنقاط والمصطلحات والأسئلة. «اختبر نفسك» يخفي الأجوبة حتى تراجع، و«حفظ PDF» يطبعها.", call("openMasterCheatSheet", "")],
    ["🃏", "بطاقات 3D مع نطق", "اضغط البطاقة (أو اسحبها) حتى تنقلب وتشوف الجواب، وبعدين اختار «حفظتها» أو «أعدها لاحقاً». المصطلحات الإنجليزية بيها 🔊 تسمع نطقها، وتگدر تفلتر حسب المادة أو غير المحفوظة.", call("openFlashArena", "")],
    ["🔥", "خطة الإنقاذ قبل الامتحان", "اختار المادة، ويحسبلك جاهزيتك من المحاضرات اللي أشّرتها «راجعته» والبطاقات اللي حفظتها، ويوزّع المحاضرات الباقية على الأيام لحد الامتحان.", call("openExamPlanner", "", "")],
    ["🧘", "وضع التركيز", "مؤقت مذاكرة بملء الشاشة: اختار 15 أو 25 أو 45 دقيقة، وحدد شنو تذاكر (مادة أو مهمة من ورقتي)، واضغط ابدأ. زر ☀️ يخلي الشاشة ما تطفى.", call("openFocusZen")],
    ["🎓", "حاسبة المعدل + شگد أحتاج بالنهائي", "حط درجة كل مادة من 100 وعدد وحداتها ويطلع معدلك وتقديرك. ومن «شگد أحتاج بالنهائي» تكتب سعيك وهدفك ويگلك كم تحتاج بالنهائي. تقديرية للمساعدة، مو نتيجة رسمية.", () => openGpa()],
    ["📋", "غياباتي (نظام بولونيا)", "اضغط + بالمادة كل ما تغيب محاضرة. ينحسب بالساعات: أي غياب = تنبيه، ساعات أسبوعين = إنذار نهائي، وأكثر = رسوب بالمادة. للمساعدة بس، والمرجع سجل السكرتارية ورئاسة القسم.", () => openAtt()],
    ["🔠", "حجم الخط", "من الإعدادات ← «المظهر و OLED» اختار حجم خط القراءة: صغير أو عادي أو كبير.", call("appearanceSheet")],
  ];
  if (typeof whatsNew === "function") {
    const _wn = whatsNew;
    whatsNew = function () {
      const out = _wn.apply(this, arguments);
      try {
        const bg = [...document.querySelectorAll(".sheet-bg")].pop(), sh = bg && bg.querySelector(".sheet"), old = sh && sh.querySelector(".card");
        if (!old || sh.querySelector("#wn3")) return out;
        const hero = sh.querySelector(".wnhero");
        if (hero) hero.innerHTML = `<b>البوصلة 3.0 ✨</b><small>أدوات جديدة للدراسة والتنظيم. اضغط أي وحدة حتى تجربها</small>`;
        const items = NEW3.concat(isPC() ? [["⌨️", "اختصارات الكيبورد (للحاسبة)", "Ctrl+K أو / للبحث، G للمعدل، A للغيابات، 1 إلى 9 للأقسام، Esc يسد النافذة، و ? لكل الاختصارات.", keysSheet]] : []);
        old.insertAdjacentHTML("beforebegin", `<div class="wn3h">الجديد بالبوصلة 3.0</div>
          <div class="card" id="wn3">${items.map((it, i) => `<div class="wn" data-wn3="${i}" role="button" tabindex="0"><div class="badge wn3i">${it[0]}</div><div class="t"><b>${_esc(it[1])}</b><small>${_esc(it[2])}</small></div><span class="chev">${typeof TI === "function" ? TI("chevron-left") : "‹"}</span></div>`).join("")}</div>
          ${typeof window.openAppTour === "function" ? `<button type="button" class="btn sec wn3tour" id="wn3tour">🧭 شوف الجديد بجولة على الشاشة</button>` : ""}
          <div class="wn3h">تحديثات سابقة</div>`);
        const closeAll = () => document.querySelectorAll(".sheet-bg").forEach((x) => x.remove());
        sh.querySelectorAll("[data-wn3]").forEach((r) => {
          const go = () => { closeAll(); _hap(); try { items[+r.dataset.wn3][3](); } catch (e) {} };
          r.onclick = go; r.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } };
        });
        const tb = sh.querySelector("#wn3tour"); if (tb) tb.onclick = () => { closeAll(); window.openAppTour(true, "new"); };
      } catch (e) {}
      return out;
    };
  }

  // ───────── اختصارات أيقونة التطبيق: ?tab=schedule أو ?tool=gpa ─────────
  try {
    const q = new URLSearchParams(location.search), tab = q.get("tab"), tool = q.get("tool");
    const okTab = tab && typeof navTabs === "function" && navTabs().some((t) => t[0] === tab);
    if (okTab) { S.tab = tab; S.subject = null; S.chatRoom = null; }
    const fn = tool === "gpa" ? openGpa : tool === "att" ? openAtt : null;
    if (okTab || fn) {
      // ننتظر لحد ما يخلص الإقلاع وتنشال بوابة التسجيل وما تكون أي نافذة ثانية مفتوحة، بعدين نفتح
      let n = 0;
      const go = () => {
        if (++n > 300) return;
        if (document.querySelector("#wgate,.sheet-bg,#tourLayer,#zenOv") || !document.querySelector("nav button")) { setTimeout(go, 600); return; }
        if (okTab && S.tab !== tab && typeof switchTab === "function") { try { switchTab(tab); } catch (e) {} }
        if (fn) {
          fn();
          // بوابة التسجيل ممكن تطلع متأخرة وتشيل النافذة؛ إذا صار هيچ نرجع ننتظر لحد ما يسجّل ونفتحها
          const mo = new MutationObserver(() => { if (document.getElementById("wgate")) { mo.disconnect(); n = 0; setTimeout(go, 600); } });
          mo.observe(document.body, { childList: true }); setTimeout(() => mo.disconnect(), 15000);
        }
        try { const p = new URLSearchParams(location.search); p.delete("tab"); p.delete("tool"); const s = p.toString(); history.replaceState(history.state, "", location.pathname + (s ? "?" + s : "") + location.hash); } catch (e) {}
      };
      setTimeout(go, 900);
    }
  } catch (e) {}

  // ───────── الدخول لمكتب القسم من الحاسبة: الرابط يفتح هنا (startapp=office_<رمز>) والعضو يأكّد ─────────
  try {
    let n = 0;
    const offGo = () => {
      let sp = ""; try { sp = (window.Telegram && Telegram.WebApp && Telegram.WebApp.initDataUnsafe && Telegram.WebApp.initDataUnsafe.start_param) || ""; } catch (e) {}
      if (!sp) { if (++n < 30) setTimeout(offGo, 300); return; }
      const lk = /^olink_([0-9a-f]{32})$/.exec(sp);
      if (lk) {
        if (document.querySelector("#wgate,.sheet-bg,#tourLayer,#splash:not([data-gone])") || !document.querySelector("nav button")) { if (++n < 200) setTimeout(offGo, 600); return; }
        sheet(`<span style="display:inline-flex;align-items:center;gap:6px">🔔 ربط رسائل مكتب القسم</span>`, `<div class="cv3" id="cv3lnk">
          <div class="cv3disc"><b>ربط حسابك بتيليكرام</b>بعد الربط توصلك رسائل «مكتب القسم» هنا بالبوت: الطلبات الجديدة، التحويلات، وملخص الخميس.</div>
          <button class="btn" id="cv3lky">✅ نعم، اربط</button><p class="cv3note" id="cv3lks"></p></div>`, (el) => {
          const b = el.querySelector("#cv3lky"), s = el.querySelector("#cv3lks");
          b.onclick = async () => { b.disabled = true; b.textContent = "يربط…";
            try { await offApi("office_link_confirm", { code: lk[1] }); b.textContent = "انربط ✅"; s.textContent = "ارجع للحاسبة، الصفحة تتحدث وحدها."; _hap(); }
            catch (e) { b.disabled = false; b.textContent = "✅ نعم، اربط"; s.textContent = "❌ " + e.message; } };
        });
        return;
      }
      const m = /^office_([0-9a-f]{32})$/.exec(sp); if (!m) return;
      if (document.querySelector("#wgate,.sheet-bg,#tourLayer,#splash:not([data-gone])") || !document.querySelector("nav button")) { if (++n < 200) setTimeout(offGo, 600); return; }
      sheet(`<span style="display:inline-flex;align-items:center;gap:6px">🏛️ دخول مكتب القسم</span>`, `<div class="cv3" id="cv3off">
        <div class="cv3disc"><b>تأكيد الدخول من الحاسبة</b>أحد طلب يفتح «مكتب القسم» بحسابك على حاسبة. إذا إنت اللي طلبته اضغط تأكيد، وإذا لا، سد هالنافذة.</div>
        <button class="btn" id="cv3offy">✅ نعم، أنا. افتح المكتب على الحاسبة</button><p class="cv3note" id="cv3offs"></p></div>`, (el) => {
        const b = el.querySelector("#cv3offy"), s = el.querySelector("#cv3offs");
        b.onclick = async () => {
          b.disabled = true; b.textContent = "يأكّد…";
          try { await offApi("office_login_confirm", { code: m[1] }); b.textContent = "تم ✅"; s.textContent = "ارجع للحاسبة، المكتب راح يفتح وحده خلال ثواني."; _hap(); }
          catch (e) { b.disabled = false; b.textContent = "✅ نعم، أنا. افتح المكتب على الحاسبة"; s.textContent = "❌ " + e.message; }
        };
      });
    };
    setTimeout(offGo, 1200);
  } catch (e) {}

  inject();
  try { render(); } catch (e) {}
})();
