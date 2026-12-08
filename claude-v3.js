// ═══════════════════════════════════════════════════════════════
// البوصلة — إضافات Claude v3 (ملف منفصل حتى يندمج بسهولة ويه أي فرع)
// - حاسبة المعدل (فصلي + تراكمي + التقدير)
// - شگد أحتاج بالنهائي حتى أنجح أو أوصل لهدفي
// - غياباتي: عدّاد لكل مادة من جدول كروبك، وتحذير قبل الحرمان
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
            <p class="cv3note">المعدل = مجموع (الدرجة × الوحدات) ÷ مجموع الوحدات. الحساب بجهازك بس، وما يوصل لأي أحد.</p>`;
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
            <p class="cv3note">النهائي = 100 − درجة السعي القصوى. إذا جامعتك تقسّم بشكل ثاني (مثلاً 30 سعي و70 نهائي) غيّر «من كم؟».</p>`;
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

  // ───────── غياباتي ─────────
  const AK = "cv3.att";
  function attCourses() {
    const g = S.grp, rows = (S.tt || []).filter((r) => r && r.course && r.status !== "rejected" && !r.replaces && (!g || !Array.isArray(r.groups) || r.groups.includes(g)));
    const m = new Map();
    rows.forEach((r) => { const k = r.course.trim(); m.set(k, (m.get(k) || 0) + 1); });
    let list = [...m.entries()].map(([name, weekly]) => ({ key: "tt:" + name, name, weekly }));
    if (!g || !list.length) list = (S.subjects || []).map((s) => ({ key: "sb:" + s.id, name: (s.icon ? s.icon + " " : "") + s.name, weekly: 1 }));
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }
  function attState() { const d = load(AK, null); return d && d.c ? d : { c: {}, weeks: 15, pct: 10 }; }
  function attInfo(d, c) {
    const total = Math.max(1, Math.round(c.weekly * (+d.weeks || 15))), allowed = Math.max(1, Math.floor(total * (+d.pct || 10) / 100)), n = +(d.c[c.key] || 0);
    const ratio = n / allowed, cls = n >= allowed ? "bad" : ratio >= 0.6 ? "warn" : "";
    return { total, allowed, n, ratio, cls };
  }
  function attWorst() {
    const d = attState(); let w = null;
    attCourses().forEach((c) => { const i = attInfo(d, c); if (i.n && (!w || i.ratio > w.i.ratio)) w = { c, i }; });
    return w;
  }
  function openAtt() {
    _hap();
    const d = attState();
    sheet(`<span style="display:inline-flex;align-items:center;gap:6px">📋 غياباتي</span>`, `<div class="cv3" id="cv3att"></div>`, (el) => {
      const box = el.querySelector("#cv3att");
      const draw = () => {
        const list = attCourses();
        box.innerHTML = `${S.grp ? "" : `<p class="cv3note" style="margin:0 2px 10px">اختار كروبك من الإعدادات حتى نجيب مواد جدولك وعدد محاضراتها بالأسبوع تلقائياً.</p>`}
          <div class="cv3two" style="margin-bottom:12px"><label style="display:block"><span class="cv3lab" style="margin-top:0">أسابيع الفصل</span><input id="cv3wk" type="text" dir="ltr" data-num="1" inputmode="numeric" min="1" max="30" value="${_esc(d.weeks)}"></label>
          <label style="display:block"><span class="cv3lab" style="margin-top:0">نسبة الحرمان %</span><input id="cv3pc" type="text" dir="ltr" data-num="1" inputmode="numeric" min="1" max="50" value="${_esc(d.pct)}"></label></div>
          <div class="cv3att">${list.map((c) => { const i = attInfo(d, c); return `<div class="cv3a ${i.cls}" data-k="${_esc(c.key)}"><div class="top"><div class="nm"><b dir="auto">${_esc(c.name)}</b><small>${c.weekly} بالأسبوع • ${i.total} بالفصل</small></div>
            <div class="ctr"><button data-d="-1" aria-label="نقّص غياب">−</button><output>${i.n}/${i.allowed}</output><button class="plus" data-d="1" aria-label="زيد غياب">+</button></div></div>
            <div class="bar"><i style="width:${Math.min(100, i.ratio * 100).toFixed(1)}%"></i></div>
            <div class="lbl"><span>${i.n > i.allowed ? `⛔ تجاوزت الحد بـ ${i.n - i.allowed}، راجع قسمك` : i.cls === "bad" ? "⚠️ وصلت الحد، أي غياب بعد = حرمان" :i.cls === "warn" ? `باقيلك ${i.allowed - i.n} بس` : i.n ? `باقيلك ${i.allowed - i.n}` : "ما غايب ولا مرة 👏"}</span><span>${Math.round(i.n / i.total * 100)}% غياب</span></div></div>`; }).join("")}</div>
          <p class="cv3note">الحد = ${_esc(d.pct)}% من محاضرات المادة بالفصل. تأكد من نسبة جامعتك (بعض الكليات 10% بدون عذر و15% بعذر). العداد بجهازك بس.</p>`;
        box.querySelectorAll(".cv3a [data-d]").forEach((b) => b.onclick = () => {
          const card = b.closest(".cv3a"), k = card.dataset.k, c = list.find((x) => x.key === k); if (!c) return;
          const before = attInfo(d, c);
          d.c[k] = Math.max(0, (+d.c[k] || 0) + +b.dataset.d); save(AK, d); _hap();
          const i = attInfo(d, c);
          if (+b.dataset.d > 0 && i.n > i.allowed && before.n <= before.allowed) _toast(`⛔ ${c.name}: تجاوزت حد الغياب`);
          else if (+b.dataset.d > 0 && i.n >= i.allowed && before.n < before.allowed) _toast(`انتبه! ${c.name}: وصلت حد الحرمان ⚠️`);
          else if (+b.dataset.d > 0 && i.allowed - i.n === 1) _toast(`باقيلك غياب واحد بس بـ ${c.name}`);
          draw();
          const nc = box.querySelector(`.cv3a[data-k="${CSS.escape(k)}"]`); if (nc && i.cls) { nc.classList.add("shake"); setTimeout(() => nc.classList.remove("shake"), 420); }
        });
        box.querySelector("#cv3wk").addEventListener("change", (e) => { const v = Math.round(num(e.target.value)); if (v > 0 && v <= 30) { d.weeks = v; save(AK, d); draw(); } });
        box.querySelector("#cv3pc").addEventListener("change", (e) => { const v = num(e.target.value); if (v > 0 && v <= 50) { d.pct = v; save(AK, d); draw(); } });
      };
      draw();
    });
  }

  // ───────── بطاقة «أدوات الطالب» بالرئيسية ─────────
  function toolsHTML() {
    const c = gpaCalc(gpaData()), w = attWorst();
    const gT = isFinite(c.sem) ? `<span class="cv3big ${grade(c.sem)[1]}">${r1(c.sem)}</span><small>${grade(c.sem)[0]}${isFinite(c.cum) ? ` • تراكمي ${r1(c.cum)}` : ""}</small>` : `<small>احسب معدلك، وشگد تحتاج بالنهائي حتى تنجح</small>`;
    const aT = w ? `<span class="cv3big ${w.i.cls || "ok"}">${w.i.n}/${w.i.allowed}</span><small dir="auto">${_esc(w.c.name.length > 22 ? w.c.name.slice(0, 21) + "…" : w.c.name)}</small>` : `<small>عدّاد غياب لكل مادة، ينبهك قبل الحرمان</small>`;
    return `<section id="cv3tools"><div class="cv3h">أدوات الطالب</div><div class="cv3g">
      <button type="button" class="cv3tile" id="cv3t1"><span class="cv3i">🎓</span><b>حاسبة المعدل</b>${gT}</button>
      <button type="button" class="cv3tile" id="cv3t2"><span class="cv3i">📋</span><b>غياباتي</b>${aT}</button></div></section>`;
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
    } catch (e) {}
  }
  const _r = render; render = function () { const out = _r.apply(this, arguments); inject(); return out; };
  // نحدّث أرقام البطاقة لما تنسد النافذة
  document.addEventListener("click", (e) => { if (e.target.closest && e.target.closest(".sheet-bg") && document.getElementById("cv3tools")) setTimeout(() => { const t = document.getElementById("cv3tools"); if (t && !document.querySelector(".cv3")) { t.remove(); inject(); } }, 60); }, true);
  window.openGpaCalc = openGpa; window.openAttendance = openAtt;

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
    if (e.ctrlKey || e.metaKey || e.altKey || typing(e.target) || sh || document.querySelector('#wgate,#zenOv,[aria-modal="true"],dialog[open]')) return;
    if (e.key === "/") { e.preventDefault(); if (typeof openGlobalSearch === "function") openGlobalSearch(); return; }
    if (e.key === "?") { e.preventDefault(); keysSheet(); return; }
    if (e.key === "g" || e.key === "G" || e.key === "ل") { e.preventDefault(); openGpa(); return; }
    if (e.key === "a" || e.key === "A" || e.key === "ش") { e.preventDefault(); openAtt(); return; }
    if (/^[1-9]$/.test(e.key) && typeof navTabs === "function" && typeof switchTab === "function") {
      const t = navTabs()[+e.key - 1]; if (t) { e.preventDefault(); switchTab(t[0]); }
    }
  });
  window.openKeyboardHelp = keysSheet;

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
        if (document.getElementById("wgate") || document.querySelector(".sheet-bg") || !document.querySelector("nav button")) { setTimeout(go, 600); return; }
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

  inject();
  try { render(); } catch (e) {}
})();
