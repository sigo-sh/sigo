// 动效口径的机器闸（ADR-0246）：交易界面不要可见过冲。
// 缓动：y1 / y2 落在 [0, 1] 时三次贝塞尔不会越出终点；x 必须在 [0, 1]（CSS 规范要求）。
// 弹簧：欠阻尼时过冲比 = exp(-ζπ / √(1-ζ²))，ζ = damping / (2√(stiffness·mass))；≤ 1% 视为不可见。
import { MOTION_DURATION, MOTION_EASING, MOTION_SPRING } from "./motion";

const MAX_SPRING_OVERSHOOT = 0.01;

function springOvershoot({
  stiffness,
  damping,
  mass,
}: {
  stiffness: number;
  damping: number;
  mass: number;
}): number {
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));
  if (zeta >= 1) return 0;
  return Math.exp((-zeta * Math.PI) / Math.sqrt(1 - zeta * zeta));
}

describe("MOTION_EASING", () => {
  it.each(Object.entries(MOTION_EASING))("%s 不过冲", (_, [x1, y1, x2, y2]) => {
    for (const x of [x1, x2]) expect(x).toBeGreaterThanOrEqual(0);
    for (const x of [x1, x2]) expect(x).toBeLessThanOrEqual(1);
    for (const y of [y1, y2]) expect(y).toBeGreaterThanOrEqual(0);
    for (const y of [y1, y2]) expect(y).toBeLessThanOrEqual(1);
  });
});

describe("MOTION_SPRING", () => {
  it.each(Object.entries(MOTION_SPRING))("%s 过冲 ≤ 1%%", (_, spring) => {
    expect(springOvershoot(spring)).toBeLessThanOrEqual(MAX_SPRING_OVERSHOOT);
  });
});

describe("MOTION_DURATION", () => {
  it("状态变化类时长不超过 400ms（pulse 是循环周期，除外）", () => {
    for (const [name, { value }] of Object.entries(MOTION_DURATION)) {
      if (name === "pulse") continue;
      expect(value, name).toBeLessThanOrEqual(400);
    }
  });
});
