// 验收 2：limits.cpuMs 能否终止死循环。ISO 在 isolate 启动时生成一次，用来判断 isolate 是否被重建。
import { WorkerEntrypoint } from "cloudflare:workers";

// 顶层（global scope）禁止生成随机数，ISO 在首次调用时懒生成
let ISO_ = null;
const iso = () => (ISO_ ??= crypto.randomUUID());
let calls = 0;

// eslint-disable-next-line import-x/no-default-export -- Dynamic Worker 的默认入口必须 default export
export default class extends WorkerEntrypoint {
  id() {
    calls += 1;
    return { iso: iso(), calls };
  }

  // 有界忙循环：本地若不执行 cpuMs，至少能跑完返回，不会把 workerd 卡死
  spin(iters) {
    let x = 0;
    for (let i = 0; i < iters; i++) x = (x + i * 1.0000001) % 1e9;
    return { iso: iso(), x };
  }

  // 真死循环
  forever() {
    for (;;) {
      /* spin */
    }
  }

  // fetch 入口的死循环：看调用方拿到的是异常还是 5xx Response
  fetch() {
    for (;;) {
      /* spin */
    }
  }
}
