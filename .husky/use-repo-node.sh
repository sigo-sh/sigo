# hook 共用：把 pnpm devEngines.runtime 托管的 Node（node_modules/.bin/node）置于 PATH 首位，
# 让 hook 里直接调用的 node / npx 与 pnpm 脚本用同一个版本，不依赖本机全局 node。
# 未 pnpm install 时该目录不存在，退回全局 node，由 scripts/check-node-version.mjs 给出提示。
export PATH="$(git rev-parse --show-toplevel)/node_modules/.bin:$PATH"
