---
name: ship
description: Ship finished Al-Bousla work to main — run check.js, bump the service-worker caches, commit with the session trailer, rebase on main and push. Use when the owner says ارفعه / ship / push.
disable-model-invocation: true
---

# /ship

1. `git status` and `git diff --stat`: only the intended files changed. Never stage `supabase/functions/booking/`.
2. `node check.js` must print «✅ كلشي سليم، تگدر ترفع.». If not, fix first. Never push on 🛑.
3. Bump caches:
   - `sw.js`: `const CACHE = "shoba-vNN";` → NN+1 (edit that exact line only; check.js verifies it still exists).
   - `map/sw.js`: `const C = "map-vNN"` → NN+1 only if `map/`, `i18n.js`, or icons changed.
4. Run `node check.js` again.
5. `git add <files by name>` (no `git add .`). Commit message in Arabic, clear, ending with:
   ```
   Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
   ```
6. `git pull -q --rebase origin main && git push -q origin HEAD:main` (never `--force`). On conflict with the other developer's files, stop and tell the owner.
7. Report in Iraqi Arabic: what went up, the new cache version, and the commit hash.
