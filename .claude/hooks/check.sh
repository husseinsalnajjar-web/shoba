#!/usr/bin/env bash
# PostToolUse: بعد تعديل ملفات الواجهة أو الدوال يشغّل check.js.
input=$(cat)
path=$(printf '%s' "$input" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);console.log((j.tool_input&&(j.tool_input.file_path||j.tool_input.path))||"")}catch{console.log("")}})')
case "$path" in
  *index.html|*i18n.js|*sw.js|*claude-v3.js|*map/*|*office/*|*supabase/functions/*)
    cd "${CLAUDE_PROJECT_DIR:-.}" || exit 0
    out=$(node check.js 2>&1)
    if [ $? -ne 0 ]; then printf '%s\n' "$out" | grep -E '❌|🛑' >&2; exit 2; fi ;;
esac
exit 0
