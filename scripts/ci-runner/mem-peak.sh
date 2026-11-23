#!/bin/sh
# mem-peak.sh — 在 job 容器内采样 cgroup 内存，给 `--concurrency` 调参留证据（ADR-0308 §7，SIGLA-2503）。
#   sh scripts/ci-runner/mem-peak.sh start    # 后台每 2s 读一次 memory.current 与 memory.stat 的 anon
#   sh scripts/ci-runner/mem-peak.sh report   # 打印峰值 / 上限（step 用 if: always()）
# 容器有自己的 cgroup 命名空间（cgroup v2），/sys/fs/cgroup 即本 job 容器，含全部子进程。
# memory.current 含可回收的页缓存，大量读文件的 job 会把它顶到上限却不 OOM；判容量看 anon（进程实占，
# SIGLA-2502 实测：lint job memory.current 恒 5120/5120，anon 3.7G）。
LOG=/tmp/sigla-mem-samples
case "${1:-}" in
  start)
    : >"$LOG"
    nohup sh -c "while :; do echo \"\$(cat /sys/fs/cgroup/memory.current 2>/dev/null || echo 0) \$(awk '/^anon /{print \$2}' /sys/fs/cgroup/memory.stat 2>/dev/null || echo 0)\" >>$LOG; sleep 2; done" \
      >/dev/null 2>&1 &
    echo "内存采样已启动（pid $!）"
    ;;
  report)
    peak=$(awk '{print $1}' "$LOG" 2>/dev/null | sort -n | tail -1)
    anon=$(awk '{print $2}' "$LOG" 2>/dev/null | sort -n | tail -1)
    max=$(cat /sys/fs/cgroup/memory.max 2>/dev/null)
    n=$(wc -l <"$LOG" 2>/dev/null)
    echo "内存峰值：anon $(( ${anon:-0} / 1048576 )) MiB（进程实占）· memory.current $(( ${peak:-0} / 1048576 )) MiB（含页缓存）/ 上限 ${max}（${n:-0} 个采样，2s 间隔）"
    ;;
  *)
    echo "用法：mem-peak.sh start|report" >&2
    exit 2
    ;;
esac
