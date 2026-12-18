#!/usr/bin/env bash
# PreToolUse: يمنع تعديل كود الحجز (مطوّر آخر) وملفات الأسرار.
input=$(cat)
path=$(printf '%s' "$input" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);console.log((j.tool_input&&(j.tool_input.file_path||j.tool_input.path))||"")}catch{console.log("")}})')
case "$path" in
  *supabase/functions/booking/*)
    echo "ممنوع: supabase/functions/booking كود مطوّر آخر. لا تعدّله." >&2; exit 2 ;;
  *.env|*.env.*|*credentials*|*secrets*)
    echo "ممنوع: ملف أسرار." >&2; exit 2 ;;
esac
exit 0
