// 验收 4：单个 isolate 内存上限。hold 挂在模块顶层，跨调用保留；ISO 判断 isolate 是否被重建。
import { WorkerEntrypoint } from "cloudflare:workers";

// 顶层（global scope）禁止生成随机数，ISO 在首次调用时懒生成
let ISO_ = null;
const iso = () => (ISO_ ??= crypto.randomUUID());
const hold = [];
let totalMb = 0;

const MB = 1024 * 1024;

function allocOne(mb, mode) {
  if (mode === "buffer") {
    // ArrayBuffer backing store（V8 external memory）
    const a = new Uint8Array(mb * MB);
    a.fill(1); // 触页，避免只是虚拟保留
    hold.push(a);
  } else {
    // JS 堆：PACKED_DOUBLE 数组，每元素 8 字节
    const n = (mb * MB) / 8;
    const a = new Array(n);
    for (let i = 0; i < n; i++) a[i] = i + 0.5;
    hold.push(a);
  }
  totalMb += mb;
}

// eslint-disable-next-line import-x/no-default-export -- Dynamic Worker 的默认入口必须 default export
export default class extends WorkerEntrypoint {
  id() {
    return { iso: iso(), totalMb };
  }

  grow(stepMb, mode) {
    allocOne(stepMb, mode);
    return { iso: iso(), totalMb };
  }

  // 单次调用里一路分配到 maxMb：看单次调用内超限时调用方拿到什么
  growTo(stepMb, mode, maxMb) {
    while (totalMb < maxMb) allocOne(stepMb, mode);
    return { iso: iso(), totalMb };
  }
}
