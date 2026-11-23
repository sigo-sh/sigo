// 验收 3 附带：Workers 里 Date.now() / performance.now() 在两次 I/O 之间冻结。不加任何屏蔽，直接量。
import { WorkerEntrypoint } from "cloudflare:workers";

// 模块顶层（isolate 启动期）读到的时间
const TOP = { date: Date.now(), perf: performance.now() };

function burn(iters) {
  let x = 0;
  for (let i = 0; i < iters; i++) x = (x + i * 1.0000001) % 1e9;
  return x;
}

const snap = () => ({ date: Date.now(), perf: performance.now() });

// eslint-disable-next-line import-x/no-default-export -- Dynamic Worker 的默认入口必须 default export
export default class extends WorkerEntrypoint {
  async run(iters) {
    const t0 = snap();
    burn(iters); // 纯 CPU，无 I/O
    const t1 = snap();
    await scheduler.wait(20); // 计时器算 I/O
    const t2 = snap();
    await new Promise((r) => setTimeout(r, 20));
    const t3 = snap();
    await Promise.resolve(); // 纯微任务，不算 I/O
    const t4 = snap();
    return {
      top: TOP,
      t0,
      t1,
      t2,
      t3,
      t4,
      deltas: {
        afterBurn: { date: t1.date - t0.date, perf: t1.perf - t0.perf },
        afterSchedulerWait20: { date: t2.date - t1.date, perf: t2.perf - t1.perf },
        afterSetTimeout20: { date: t3.date - t2.date, perf: t3.perf - t2.perf },
        afterMicrotask: { date: t4.date - t3.date, perf: t4.perf - t3.perf },
      },
    };
  }
}
