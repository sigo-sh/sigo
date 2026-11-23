import { describe, expect, it } from "vitest";

import { randomDeviceAgentName } from "./deviceAgentName";
import { DEVICE_AGENT_NAME_PATTERN } from "./deviceSession";

describe("randomDeviceAgentName（ADR-0207 §5）", () => {
  it("sigla-<6 位 base32>，16 字符内", () => {
    let i = 0;
    const name = randomDeviceAgentName(() => i++);
    expect(name).toBe("sigla-abcdef");
    expect(name).toMatch(DEVICE_AGENT_NAME_PATTERN);
    expect(name.length).toBeLessThanOrEqual(16);
  });

  it("抽到 sigla-mobile 就重抽（不能顶掉手机的 agent）", () => {
    const mobile = [12, 14, 1, 8, 11, 4];
    const sequence = [...mobile, 0, 0, 0, 0, 0, 0];
    let i = 0;
    expect(randomDeviceAgentName(() => sequence[i++] ?? 0)).toBe("sigla-aaaaaa");
  });
});
