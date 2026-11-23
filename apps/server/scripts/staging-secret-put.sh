#!/bin/zsh
# 往 staging Worker（sigla-api-testnet）写一个 secret，值不经过终端输出。
# 只写 staging：--env="" 写死，且先核 wrangler 顶层 name 是 sigla-api-testnet；mainnet 一律走人工。
#
# 用法（在仓库根目录）：
#   zsh apps/server/scripts/staging-secret-put.sh <SECRET_NAME> --from-file <path>   # 值来自文件（首行）
#   zsh apps/server/scripts/staging-secret-put.sh <SECRET_NAME> --generate <path>    # 生成 32 字节 hex，存到 <path>（0600）后写入
set -eu
name=${1:?SECRET_NAME}; mode=${2:?--from-file|--generate}; file=${3:?path}
[[ $name =~ '^[A-Z][A-Z0-9_]*$' ]] || { echo "bad secret name: $name" >&2; exit 2; }
root=$(git rev-parse --show-toplevel)
cd "$root/apps/server"
top=$(node -e "const s=require('fs').readFileSync('wrangler.jsonc','utf8').replace(/^\s*\/\/.*$/mg,'');console.log(JSON.parse(s.replace(/,(\s*[}\]])/g,'\$1')).name)")
[[ $top == sigla-api-testnet ]] || { echo "top-level worker is '$top', not sigla-api-testnet — refusing" >&2; exit 2; }
case $mode in
  --generate) umask 077; openssl rand -hex 32 > "$file" ;;
  --from-file) [[ -s $file ]] || { echo "empty or missing: $file" >&2; exit 2; } ;;
  *) echo "mode must be --from-file or --generate" >&2; exit 2 ;;
esac
head -n1 "$file" | tr -d '\n' | npx wrangler secret put "$name" --env=""
echo "set $name on sigla-api-testnet (value from $file)"
