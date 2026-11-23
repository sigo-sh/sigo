#!/usr/bin/env sh
# CI gates job 的秒级闸清单（ADR-0308 §4，SIGLA-2507；原 pre-push 闸的秒级段）。
# 调用方：.github/workflows/ci.yml 的 gates job、`pnpm check`（scripts/check.mjs）。本地钩子不再调用本文件——
# pre-push 只做不可逆检查（防泄密 *.har + Node 版本，见 .husky/pre-push）。
# typecheck / ESLint / affected 测试是 CI 的独立 job（ci.yml），不在这里。
# 每段都经 gate() 计时，结束时（含红闸退出）打印分段表——耗时归因不再靠事后反推。
set -u
cd "$(git rev-parse --show-toplevel)" || exit 1

# ── 分段计时 ────────────────────────────────────────────────────────────────
# 秒级粒度，只用 date +%s，无额外依赖。2026-11-14 基线：本段合计 49s。
_GATE_LOG=$(mktemp "${TMPDIR:-/tmp}/sigla-ci-gates-timing.XXXXXX") || exit 1

_print_timing() {
  [ -s "$_GATE_LOG" ] || return 0
  _total=0
  printf '\n── 秒级闸分段计时（秒）\n'
  while IFS="	" read -r _secs _label _flag; do
    _total=$((_total + _secs))
    if [ "$_flag" = "fail" ]; then
      printf '  %6ss  %s  ✗\n' "$_secs" "$_label"
    else
      printf '  %6ss  %s\n' "$_secs" "$_label"
    fi
  done < "$_GATE_LOG"
  printf '  %6ss  合计\n' "$_total"
  rm -f "$_GATE_LOG" # 幂等：红闸 exit 后 EXIT 陷阱不会再打一遍
}

gate() {
  _gate_label=$1
  shift
  _gate_start=$(date +%s)
  if "$@"; then
    printf '%s\t%s\tok\n' "$(( $(date +%s) - _gate_start ))" "$_gate_label" >> "$_GATE_LOG"
  else
    _gate_secs=$(( $(date +%s) - _gate_start ))
    printf '%s\t%s\tfail\n' "$_gate_secs" "$_gate_label" >> "$_GATE_LOG"
    printf '\n✗ %s 红了（%ss）；分段表见下方。\n' "$_gate_label" "$_gate_secs"
    exit 1
  fi
}

# 红闸 / Ctrl-C 也要出表（INT 先出表再按中断退出，EXIT 陷阱随即因日志已删而空转）。
trap '_print_timing' EXIT
trap '_print_timing; exit 130' INT TERM

# Node 版本闸：跑错版本时下面的闸会以无关的方式崩（如 Node 18 缺 import.meta.dirname），先拦。
gate "Node 版本" node scripts/check-node-version.mjs

# 入库闸：被跟踪的 *.har 一律拒绝（SIGLA-1398 包 J）
gate "入库闸（*.har）" node scripts/tracked-secrets-guard.mjs --tracked

# Tracker 收口护栏：GitHub issues 只读，新增 issue 一律走 tracker（ADR-0309）。
gate "tracker 收口护栏" pnpm tracker:guard

# D1 迁移 phase 闸（ADR-0318 §4.5，SIG-72）：每份迁移首行须 `-- phase: expand|contract`，含 DROP / RENAME 的须 contract。秒级。
gate "D1 迁移 phase" node scripts/release/migration-phase.mjs

# 设计 token 产物闸（ADR-0184）：theme.css / palette.generated.ts 必须等于从 packages/design-tokens
# 重新生成的结果——手改产物或改源忘生成都红。修法：pnpm tokens:generate。秒级。
gate "设计 token 产物" pnpm tokens:check

# i18n catalog 覆盖闸：用了 @lingui macro 的 context 必须有 catalog，否则生产构建把文案
# 渲染成裸 hash id（dev 被 inline fallback 掩盖，只在部署后暴露）。源码级扫描，秒级。
gate "i18n catalog 覆盖" node scripts/i18n-catalog-coverage.mjs

# .po 重复词条闸：同一 catalog 同一 msgctxt+msgid 出现两次（常见于手工 / union 合并 .po 冲突），
# Lingui 静默取其一、译文可能丢。合并驱动见 scripts/po-merge-driver.mjs。
# 另断言 ADR-0332 §3：两壳不同功能面共用的短 msgid 必须带 context（存量冻结 baseline）。秒级。
gate "i18n .po 重复词条" node scripts/i18n-po-duplicates.mjs

# 英文源护栏：en-US 源 catalog 的 msgid 必须英文（含 CJK = 非英文源串）。约定 sourceLocale=en-US
# （ADR-0012），但 jsx-no-literals 受 ignoreProps/elementOverrides 限制漏 `label="中文"`/`<Trans>中文</Trans>`。
# baseline 冻存量，新增中文源 or 修复存量都 exit1（双向闸）。
gate "i18n 英文源" node scripts/i18n-english-source.mjs check

# 用户可见 TSX 文案必须进 Lingui；同时拦 React Compiler 不支持的 t 插值模板。
gate "i18n 可见文案" node scripts/i18n-visible-source.mjs

# 取 push 前的 SHA：自建 runner 偶发 DNS 解析失败（SIG-53 复盘：`Could not resolve host: github.com`），
# 重试 3 次（间隔 5s / 10s）；仍失败就明说是网络，下游 ADR 闸照旧 fail-closed 报「解析不了」。
fetch_adr_base() {
  for _wait in 5 10 0; do
    git fetch --no-tags --depth=1 origin "$1" && return 0
    [ "$_wait" -gt 0 ] && { printf '⚠ fetch ADR 基准 %s 失败，%ss 后重试\n' "$1" "$_wait"; sleep "$_wait"; }
  done
  printf '✗ fetch ADR 基准 %s 三次都失败（看上面 git 报错：Could not resolve host 等是网络，重跑该 job 即可），ADR 闸会因基准缺失报红\n' "$1"
  return 1
}

# ADR 两点比较的基准（ADR-0333 §2）：adr-immutable 比正文、arch-adr-citations 找新增行里的撞号裸引都用它。
# 只在 CI 里设；本地不设，脚本缺省取 merge-base(origin/develop, HEAD)（见 scripts/adr-frontmatter.mjs resolveBase）。
# PR = HEAD^1：pull_request 检出的是 GitHub 合成的 merge commit，第一亲本就是合成那一刻的目标分支 tip，
# 与被测树同源（ci.yml gates job 的 checkout 取 fetch-depth 2，^1 在本地）。不用 origin/<base>：
# 它是之后单独 fetch 的，目标分支在两步之间前进了，两点 diff 就会把别人新合入的 ADR 改动算到本 PR 头上。
# develop / main push = push 前的 SHA，浅取 depth 1。
# 取不到时 ADR_BASE 仍指向它，脚本解析失败即红（fail-closed），不静默退回别的基准。
if [ -n "${GITHUB_EVENT_NAME:-}" ] && [ -z "${ADR_BASE:-}" ]; then
  case "$GITHUB_EVENT_NAME" in
    pull_request)
      ADR_BASE="HEAD^1"
      ;;
    push)
      ADR_BASE=$(node -e 'const e=require(process.env.GITHUB_EVENT_PATH);process.stdout.write(e.before||"")')
      case "$ADR_BASE" in
        "" | 0000000000000000000000000000000000000000) ADR_BASE=origin/develop ;;
        *) git cat-file -e "$ADR_BASE^{commit}" 2>/dev/null || fetch_adr_base "$ADR_BASE" ;;
      esac
      ;;
    *) ADR_BASE=origin/develop ;;
  esac
  export ADR_BASE
  printf 'ADR 基准：%s\n' "$ADR_BASE"
fi

# 架构审计（与 CI 同一份清单，见 scripts/arch-audit.mjs）：glob 空集 / harness 路径 / headless 纯净度 /
# 薄路由 / context 层根 / 装配层目录形态 / 交易 ticket 边界 / kernel 准入 / 包根门 / CONTEXT-MAP 覆盖 / ADR 撞号 /
# ADR 正文不可改 / ADR 索引 / ADR 引证时效 / mobile metro 单例收敛 / mobile 原生依赖准入登记。
# 合计 ~30s（metro 单例扫描占大头）；一次报出所有红闸。
gate "架构审计" pnpm arch:audit

# 构建期 env 双白名单闸：vite ENV_WHITELIST 读的变量必须同时进 turbo build task 的 env，
# 否则 turbo strict env mode 在进 vite 之前就把它剥掉了（票 01 哨兵值实测坐实）。
# 失败模式恒为「构建绿、站点起、功能静默失效」，人肉 review 结构性看不见（两份文件、
# 两种格式、改动通常不在同一个 PR）。豁免要显式写理由，未列出的新变量 fail-closed。
# 毫秒级（只读两份配置）。捕获率红绿环在 CI（build-env:allowlist:fixtures）。
gate "构建期 env 白名单" node scripts/build-env-allowlist.mjs

# Workers 工具链单版本闸（SIGLA-2509）：wrangler / vitest-pool-workers 各包只许写 `catalog:`，版本只在
# pnpm-workspace.yaml 定义一处。混版本 = dev 脚本调到的 workerd 与包声明对不上 + 多个 workerd 混写本地 state。
# 毫秒级（只读 package.json）。self-test 红绿环：pnpm toolchain:single-version:self-test。
gate "Workers 工具链单版本" node scripts/toolchain-single-version.mjs

# AGENTS.md 体积预算闸：常驻上下文的文档只增不减会淹掉硬规则（apps/mobile/AGENTS.md 曾到 53k 字符）。
# 每份 ≤ 预算、单行 ≤ 600 字符、相对链接可达、同目录有 CLAUDE.md symlink；超了下沉到模块旁嵌套 AGENTS.md。
# 毫秒级（只读 AGENTS.md）。self-test 红绿环：pnpm agents:budget:self-test。
gate "AGENTS.md 预算" node scripts/agents-doc-budget.mjs

# 金额舍位闸 baseline 棘轮（SIGLA-735 / ADR-0132 决策 5）：52 处 / 23 文件存量冻在
# tooling/eslint-rules/quote-format-gate.baseline.json，清单**只减不增**——往里加行 = 把「待还的债」
# 改成「合法的例外」，闸就白上了；修掉了不同批收缩额度 = 旧额度吞掉未来的新增（假绿）。
# 新增违规那一侧由 lint:repo 拦（两条规则是 error 级）。
# ~5s（只装这两条规则扫罩面内已跟踪文件，不带 type-aware）。捕获率红绿环在 CI。
gate "金额舍位闸 baseline" pnpm quote-gate:baseline
