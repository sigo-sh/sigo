#!/bin/sh
# 校验一份 dogfood 巡检报告是否满足交付契约。
# 用法：sh .agents/skills/dogfood/references/report-check.sh <report.md>
# 退出码 0 表示结构完整且证据路径存在；非 0 时逐行打印缺口。
set -eu

report=${1:?usage: report-check.sh <report.md>}
if [ ! -f "$report" ]; then
  echo "missing: $report"
  exit 1
fi

failed=0
missing() {
  echo "missing: $1"
  failed=1
}

for heading in '## 结论' '## 范围' '## 环境' '## 发现' '## 证据' '## 清理' '## 未验证'; do
  grep -qxF "$heading" "$report" || missing "$heading"
done

grep -Eq '^结论：(通过|不通过|部分通过)$' "$report" ||
  missing '结论：(通过|不通过|部分通过)，独立一行'

grep -Eq '^- git HEAD：[0-9a-f]{40}$' "$report" ||
  missing '- git HEAD：<40 位 sha>'
grep -Eq '^- hc：[0-9]+\.[0-9]+\.[0-9]+$' "$report" ||
  missing '- hc：<x.y.z>'
grep -Eq '^- Companion：https?://' "$report" ||
  missing '- Companion：<origin>'
grep -Eq '^- core socket：/' "$report" ||
  missing '- core socket：<绝对路径>'
grep -Eq '^- 平台：.+' "$report" || missing '- 平台：<web / iOS / Android / 真机>'

for label in '已知未完成' '真实问题' '未验证'; do
  if ! grep -q "^- \[$label\] " "$report"; then
    missing "- [$label] <条目；没有就写 无>"
  fi
done

evidence=$(
  awk '/^## 证据$/{found=1; next} /^## /{found=0} found' "$report" |
    grep -E '^- /' || true
)
if [ -z "$evidence" ]; then
  missing '## 证据 至少一条 “- /绝对路径”'
else
  tmp=$(mktemp "${TMPDIR:-/tmp}/dogfood-report-check.XXXXXX")
  trap 'rm -f "$tmp"' EXIT HUP INT TERM
  printf '%s\n' "$evidence" | while IFS= read -r line; do
    path=${line#- }
    [ -e "$path" ] || printf 'missing: 证据路径不存在 %s\n' "$path"
  done > "$tmp"
  if [ -s "$tmp" ]; then
    cat "$tmp"
    failed=1
  fi
fi

cleanup=$(
  awk '/^## 清理$/{found=1; next} /^## /{found=0} found' "$report" |
    grep -v '^[[:space:]]*$' || true
)
[ -n "$cleanup" ] || missing '## 清理 说明本次资源已清理'

if [ "$failed" -ne 0 ]; then
  exit 1
fi
echo "ok: $report"
