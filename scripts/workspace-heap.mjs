// workspace-heap.mjs — workspace-lint.mjs / workspace-check-types.mjs 共用的 Node 堆上限（SIGLA-2502）。
//
// 必须低于 CI 自建 runner 容器的 5G cgroup（ADR-0308 §7）：给 8192 时 V8 按 8G 余量懒回收，mobile 单包把容器
// 顶到 5120MiB 被 cgroup 静默杀掉（无任何输出、exit 1）；不给时 Node 按 cgroup 推默认堆（5G 容器约 2G），
// mobile 的 tsc 会 heap OOM。3584 让 V8 在限额内主动 GC，真不够时以 heap OOM 报红，而不是被杀。
// 两个 runner 的 turbo inputs（turbo.json lint / check-types）都含本文件。
export const WORKSPACE_HEAP_MB = 3584;
