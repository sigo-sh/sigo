# hook 共用：pnpm-lock.yaml 在 $1..$2 之间变了就同步依赖（只用 store 里已有的包，秒级）。
# 不同步的后果：合 develop 带进新依赖后，type-aware lint 把缺包类型当 error 报一片「could not be resolved」，
# 拦下合并提交；跑测试 / 起 dev 也会缺模块。同步失败只提示，不拦 git 操作。
# 新建 worktree 时旧 HEAD 为全零：交给建 worktree 的流程装依赖，这里不抢。
if [ "$1" = "0000000000000000000000000000000000000000" ] || [ "$1" = "$2" ] || git diff --quiet "$1" "$2" -- pnpm-lock.yaml 2>/dev/null; then
  return 0 2>/dev/null || exit 0
fi
echo "pnpm-lock.yaml 有变化，同步依赖：pnpm install --frozen-lockfile --prefer-offline"
pnpm install --frozen-lockfile --prefer-offline >/dev/null 2>&1 \
  || echo "⚠ 依赖同步失败，请手动跑 pnpm install"
