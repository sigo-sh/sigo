import { describe, expect, it } from "vitest";

import { REMOTE_BUDGET_MAX, REMOTE_BUDGET_MIN, RemotePacer } from "./remote-pacer.ts";

/** 手动推进的时钟与定时器。 */
function clock() {
  let now = 0;
  const timers: { at: number; run: () => void; id: number }[] = [];
  let next = 1;
  return {
    now: () => now,
    setTimer(run: () => void, ms: number) {
      const id = next++;
      timers.push({ at: now + ms, run, id });
      return id;
    },
    clearTimer(id: unknown) {
      const index = timers.findIndex((timer) => timer.id === id);
      if (index >= 0) timers.splice(index, 1);
    },
    advance(ms: number) {
      const until = now + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const timer = timers[0];
        if (!timer || timer.at > until) break;
        timers.shift();
        now = timer.at;
        timer.run();
      }
      now = until;
    },
  };
}

function pacer() {
  const time = clock();
  const grants: string[] = [];
  const pacer = new RemotePacer({
    now: time.now,
    setTimer: time.setTimer,
    clearTimer: time.clearTimer,
    grant: (id) => grants.push(id),
  });
  return { time, grants, pacer };
}

describe("RemotePacer", () => {
  it("Host 出过一批后，间隔够了且在途字节没到预算就再放一次 ready", () => {
    const { time, grants, pacer: subject } = pacer();
    subject.open("a");
    expect(grants).toEqual([]);
    subject.emitted("a");
    subject.sent(1000);
    time.advance(100);
    expect(grants).toEqual(["a"]);
    // 已放行、Host 还没出帧：不重复放。
    time.advance(100);
    expect(grants).toEqual(["a"]);
  });

  it("在途字节到了预算就停，客户端确认后接着放", () => {
    const { time, grants, pacer: subject } = pacer();
    subject.open("a");
    subject.emitted("a");
    subject.sent(REMOTE_BUDGET_MAX * 2);
    time.advance(1000);
    expect(grants).toEqual([]);
    subject.ack(REMOTE_BUDGET_MAX * 2);
    time.advance(20);
    expect(grants).toEqual(["a"]);
    expect(subject.stats().inflight).toBe(0);
  });

  it("关掉的订阅不再放行", () => {
    const { time, grants, pacer: subject } = pacer();
    subject.open("a");
    subject.emitted("a");
    subject.close("a");
    time.advance(100);
    expect(grants).toEqual([]);
  });

  it("确认晚于往返基线（排队）时收缩预算，往返回到基线时增长", () => {
    const { time, pacer: subject } = pacer();
    subject.open("a");
    let sent = 0;
    // 基线：100ms 往返。
    for (let index = 0; index < 5; index++) {
      sent += 4000;
      subject.emitted("a");
      subject.sent(4000);
      time.advance(100);
      subject.ack(sent);
    }
    const grown = subject.stats().budget;
    expect(subject.stats().minRttMs).toBe(100);
    // 排队：往返涨到 600ms。
    for (let index = 0; index < 5; index++) {
      sent += 4000;
      subject.emitted("a");
      subject.sent(4000);
      time.advance(600);
      subject.ack(sent);
    }
    expect(subject.stats().budget).toBeLessThan(grown);
    expect(subject.stats().budget).toBeGreaterThanOrEqual(REMOTE_BUDGET_MIN);
  });

  it("100ms 往返、限速 256 KiB/s 的模拟链路上刷屏：在途字节有上界、排队时延有界，前台订阅照样拿到放行", () => {
    const { time, grants, pacer: subject } = pacer();
    const RTT = 100;
    const RATE = 256 * 1024; // 字节/秒
    const BATCH = 48 * 1024; // 刷屏时每批压缩后的字节
    // 链路：按限速排队发送，到达后半个往返，客户端下一个显示帧（16ms）确认，确认再走半个往返。
    let linkFreeAt = 0;
    let sent = 0;
    let maxInflight = 0;
    let maxQueueMs = 0;
    const deliver = (bytes: number) => {
      const start = Math.max(time.now(), linkFreeAt);
      linkFreeAt = start + (bytes / RATE) * 1000;
      maxQueueMs = Math.max(maxQueueMs, start - time.now());
      sent += bytes;
      const total = sent;
      time.setTimer(() => subject.ack(total), linkFreeAt - time.now() + RTT + 16);
    };
    const flood = "flood";
    const front = "front";
    subject.open(flood);
    subject.open(front);
    let frontGrants = 0;
    // Host：flood 每次放行就出一大批；front 每秒有一次按键回显（小批）。
    const onGrant = () => {
      while (grants.length) {
        const id = grants.shift();
        if (id === front) frontGrants++;
        if (id === flood) {
          subject.emitted(flood);
          subject.sent(BATCH);
          deliver(BATCH);
        }
        maxInflight = Math.max(maxInflight, subject.stats().inflight);
      }
    };
    subject.emitted(flood);
    subject.sent(BATCH);
    deliver(BATCH);
    for (let ms = 0; ms < 20_000; ms += 5) {
      time.advance(5);
      onGrant();
      if (ms % 1000 === 0) {
        subject.emitted(front);
        subject.sent(300);
        deliver(300);
      }
    }
    // 在途字节受预算上限约束；排队时延保持在几百毫秒内（不是无限积压）。
    expect(maxInflight).toBeLessThanOrEqual(REMOTE_BUDGET_MAX + BATCH);
    expect(maxQueueMs).toBeLessThan(1500);
    // 20 秒里链路最多送 5 MiB：刷屏流量不超过链路能力，前台订阅每秒都拿到放行。
    expect(sent).toBeLessThanOrEqual(RATE * 21);
    expect(frontGrants).toBeGreaterThanOrEqual(15);
  });

  it("写类请求之后（SIGO-191）立即放行一次：绕过 16ms 间隔，但不绕在途预算", () => {
    const { time, grants, pacer: subject } = pacer();
    subject.open("a");
    subject.emitted("a");
    subject.sent(1000);
    time.advance(16);
    expect(grants).toEqual(["a"]);
    // 刚放行过、Host 立刻又出了一批：平时要等满 16ms。
    subject.emitted("a");
    subject.sent(1000);
    time.advance(1);
    expect(grants).toEqual(["a"]);
    subject.nudge("a");
    expect(grants).toEqual(["a", "a"]);
    // 只绕一次：下一批照常等间隔。
    subject.emitted("a");
    time.advance(1);
    expect(grants).toEqual(["a", "a"]);
    time.advance(15);
    expect(grants).toEqual(["a", "a", "a"]);

    // 在途到了预算：催也不放。
    const other = pacer();
    other.pacer.open("b");
    other.pacer.emitted("b");
    other.pacer.sent(REMOTE_BUDGET_MAX * 2);
    other.pacer.nudge("b");
    expect(other.grants).toEqual([]);
  });

  it("订阅手里还有许可时催一下，留给它下一批用", () => {
    const { time, grants, pacer: subject } = pacer();
    subject.open("a");
    subject.nudge("a");
    expect(grants).toEqual([]);
    subject.emitted("a");
    subject.sent(100);
    time.advance(1);
    expect(grants).toEqual(["a"]);
  });
});
