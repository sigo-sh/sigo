# metro 自愈（ios-sim.sh / ios-device.sh 共用，source 引入）
# 调用方需先定义：METRO_PORT、METRO_LOG、CHECKOUT_ROOT、CLEAR（0/1）
# expo-dev-client 冷启必须经深链带 metro URL 才会连 dev server 加载 bundle，
# 所以 metro 必须先在 :METRO_PORT 跑起来。这里探测 → 缺则后台拉起 → 等 ready，
# 而不是像旧版那样假设「你另开终端 pnpm start」（撞端口占用会非交互 exit 1）。
metro_running() {
  curl -sf "http://localhost:${METRO_PORT}/status" 2>/dev/null | grep -q "packager-status:running"
}

# 端口上那个 metro 的工作目录（判它属于哪个 checkout）。取不到则回空串。
metro_cwd() {
  local pid
  pid="$(lsof -nP -iTCP:"${METRO_PORT}" -sTCP:LISTEN -t 2>/dev/null | head -1)"
  [ -n "${pid}" ] || return 0
  lsof -a -p "${pid}" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p' | head -1
}

# 只复用**本 checkout** 的 metro。端口活着≠是我们的：主仓与各 worktree 常年各占一个端口，
# 复用别人的会让 App 静默加载别的分支的 bundle——不报错，只是你的改动一条都不生效。
metro_is_ours() {
  local cwd
  cwd="$(metro_cwd)"
  [ -n "${cwd}" ] || return 1
  case "${cwd}" in
    "${CHECKOUT_ROOT}"|"${CHECKOUT_ROOT}"/*) return 0 ;;
    *) return 1 ;;
  esac
}

ensure_metro() {
  # --clear 要清缓存：缓存只在 metro 启动时重置，故先杀掉在跑的再带 --clear 重起
  if [ "${CLEAR}" = "1" ] && metro_running && metro_is_ours; then
    echo "› --clear：重启 metro 清缓存…"
    lsof -ti ":${METRO_PORT}" 2>/dev/null | xargs kill 2>/dev/null || true
    sleep 1
  fi

  if metro_running; then
    if metro_is_ours; then
      echo "› 复用已在 :${METRO_PORT} 的 metro（本 checkout）"
      return
    fi
    echo "✗ :${METRO_PORT} 上的 metro 不属于本 checkout，拒绝复用。" >&2
    echo "  它的 cwd： $(metro_cwd)" >&2
    echo "  本 checkout：${CHECKOUT_ROOT}" >&2
    echo "  复用它会让 App 静默加载**另一个分支**的 bundle（不报错，改动就是不生效）。" >&2
    echo "  解法：换端口重跑 → METRO_PORT=<空闲端口> pnpm ios（或 ios:device）" >&2
    exit 1
  fi

  local extra=""
  [ "${CLEAR}" = "1" ] && extra=" --clear"
  echo "› 后台拉起 metro（:${METRO_PORT}${extra}）→ 日志 ${METRO_LOG}"
  # 脱离本脚本进程组后台跑，脚本退出后 metro 存活；env(.env.local) 由 expo 自身加载
  RCT_METRO_PORT="${METRO_PORT}" nohup pnpm exec expo start --dev-client --port "${METRO_PORT}"${extra} \
    > "${METRO_LOG}" 2>&1 &
  disown || true

  for _ in $(seq 1 60); do
    metro_running && { echo "  ✓ metro ready"; return; }
    sleep 1
  done
  echo "✗ metro 60s 内没起来，看日志：${METRO_LOG}" >&2
  exit 1
}

