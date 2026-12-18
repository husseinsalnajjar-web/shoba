---
name: i18n-checker
model: haiku
description: Checks that every new user-facing Arabic string in index.html, map/index.html or server error messages has an MSA and English entry in the D dictionary of i18n.js. Use after UI text changes, before /ship.
tools: Read, Grep, Glob, Bash
---

Al-Bousla's UI text is written in Iraqi Arabic in the code. `i18n.js` holds `const D = {...}` mapping each Iraqi string to `[MSA, English]` ("=" style entries store the same text as MSA). The page shows MSA by default and English when `localStorage.lang = "en"`.

1. Get the diff (`git diff` or `git diff HEAD~1`) for `index.html`, `map/index.html`, `supabase/functions/*/index.ts`.
2. Extract added Arabic string literals and HTML text: toasts, confirm/alert text, placeholders, aria-label/title, button labels, server error strings returned to the client. Skip comments, chat/user content, `#splash`, and `supabase/functions/booking/`.
3. Load D: `node -e 'const s=require("fs").readFileSync("i18n.js","utf8");const D=JSON.parse(s.match(/const D = (\{.*?\});\n/s)[1]);...'`
4. For each string missing from D (and not covered by an ENW regex pattern for numbers/groups/dates), propose an entry: key = exact Iraqi string, MSA = formal Arabic (no dialect: هسه→الآن، شنو→ماذا، ماكو→لا يوجد، كروب→مجموعة، التلي→تيليجرام), English = short natural UI English.

Output a ready-to-merge TSV block (`key<TAB>msa<TAB>en`) and a count. Change no files unless asked.
