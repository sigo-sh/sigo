#!/usr/bin/env bash
#
# scan-staged.sh — 提交前扫描暂存区的敏感文件名与常见凭据。
#
# 用法：bash .agents/skills/commit/scan-staged.sh
# 退出码：0 未发现；1 发现敏感内容（必须停下处理）；2 环境/用法错误。
#
# 只检查暂存区，不替代人工阅读 git diff --cached。模式是启发式，命中时先判断
# 是否为真实凭据；不要在输出中回显命中的明文值。
#
set -euo pipefail

die() { printf '错误: %s\n' "$*" >&2; exit 2; }
emit() { printf '%s\n' "$*"; }

git rev-parse --git-dir >/dev/null 2>&1 || die "不在 git 仓库内"

STAGED="$(git diff --cached --name-only --diff-filter=ACMR -z | tr '\0' '\n')"
if [ -z "$STAGED" ]; then
  emit "暂存区为空，没有可检查的内容"
  exit 0
fi

FINDINGS=0

while IFS= read -r file; do
  [ -n "$file" ] || continue
  base="${file##*/}"
  case "$base" in
    .env | .dev.vars | .npmrc | id_rsa | id_rsa.* | id_dsa | id_dsa.* | id_ecdsa | id_ecdsa.* | id_ed25519 | id_ed25519.* | *.pem | *.key | *.p8 | *.p12 | *.pfx | *.jks | *.keystore | *.mobileprovision | *.provisionprofile | *.sqlite | *.sqlite3 | *secrets.env | *secret.env | credentials.json | credentials.yaml | credentials.yml | google-services.json)
      emit "敏感文件名: $file"
      FINDINGS=$((FINDINGS + 1))
      ;;
    .env.*)
      if [ "$base" != ".env.example" ]; then
        emit "敏感文件名: $file"
        FINDINGS=$((FINDINGS + 1))
      fi
      ;;
  esac
done <<< "$STAGED"

ADDED="$(git diff --cached --unified=0 --no-color --no-ext-diff | grep -E '^\+' | grep -vE '^\+\+\+' || true)"

check_content() {
  local label="$1" pattern="$2"
  if printf '%s\n' "$ADDED" | grep -Eq -- "$pattern"; then
    emit "敏感内容模式: $label"
    FINDINGS=$((FINDINGS + 1))
  fi
}

check_content "AWS access key" 'AKIA[0-9A-Z]{16}'
check_content "AWS temporary access key" 'ASIA[0-9A-Z]{16}'
check_content "GitHub token" 'gh[pousr]_[A-Za-z0-9]{36,}'
check_content "Slack token" 'xox[baprs]-[A-Za-z0-9-]{10,}'
check_content "Stripe live secret" 'sk_live_[A-Za-z0-9]{16,}'
check_content "sk- 风格密钥" 'sk-[A-Za-z0-9]{32,}'
check_content "Herdbeat 密钥赋值" 'HERDBEAT_(ACCOUNTS|RELAY_CONNECTOR_KEY|EXPO_ACCESS_TOKEN)[[:space:]]*=[[:space:]]*["'"'"']?[A-Za-z0-9_+/=-]{16,}'
check_content "中继账号密钥字段" '"(discovery|connector)"[[:space:]]*:[[:space:]]*"[A-Za-z0-9_-]{32,}"'
check_content "私钥头" 'BEGIN[[:space:]]+([A-Z]+[[:space:]]+)?PRIVATE[[:space:]]+KEY'
check_content "Bearer 长令牌" 'Bearer[[:space:]]+[A-Za-z0-9._~+/-]{24,}'

if [ "$FINDINGS" -gt 0 ]; then
  emit ""
  emit "敏感内容检查失败：$FINDINGS 项。不要提交；先人工核对 git diff --cached。"
  exit 1
fi

emit "敏感内容检查通过（仅暂存区，启发式）"
