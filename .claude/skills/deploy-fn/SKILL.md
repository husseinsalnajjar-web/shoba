---
name: deploy-fn
description: Deploy one or more Al-Bousla Supabase edge functions as a shim pinned to a pushed commit via jsdelivr. Use for /deploy-fn <name...> after the function code is pushed to main.
disable-model-invocation: true
---

# /deploy-fn <name> [name...]

Functions live in `supabase/functions/<name>/index.ts`. Deployed code is a tiny shim that imports files from a pinned commit:

```ts
import "https://cdn.jsdelivr.net/gh/husseinsalnajjar-web/shoba@<SHA>/supabase/functions/_shared/ban.ts";   // gated functions only
import "https://cdn.jsdelivr.net/gh/husseinsalnajjar-web/shoba@<SHA>/supabase/functions/_shared/route.ts"; // if the live shim has it
import "https://cdn.jsdelivr.net/gh/husseinsalnajjar-web/shoba@<SHA>/supabase/functions/<name>/index.ts";
```

Steps:
1. Never deploy `booking` (other developer). Never read or print secrets.
2. Make sure the change is pushed; `SHA=$(git rev-parse HEAD)` must exist on origin/main.
3. For each function, read the live shim (Supabase MCP `get_edge_function`, project `htkuiwkklrzgopyycary`) and note its pinned commit and which `_shared` imports it has. Keep the same import list.
4. `git diff --stat <old> <SHA> -- supabase/functions/<name> supabase/functions/_shared`: show the owner what will go live beyond the intended change. Unexpected changes → stop and ask.
5. Deploy with `deploy_edge_function`, `verify_jwt: false`, single file `index.ts` = the shim with the new SHA.
6. Check `function_edge_logs` a minute later for non-2xx/5xx on that function id.
7. Report in Iraqi Arabic: which functions, new version numbers, commit.
