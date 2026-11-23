import { describe, expect, test } from "vitest";

import { formatElapsedHms } from "./twapTime";

describe("formatElapsedHms", () => {
  test("零填充 HH:MM:SS", () => {
    expect(formatElapsedHms(0)).toBe("00:00:00");
    expect(formatElapsedHms(5)).toBe("00:00:05");
    expect(formatElapsedHms(65)).toBe("00:01:05");
    expect(formatElapsedHms(3661)).toBe("01:01:01");
  });

  test("超 24h 不溢出（小时位可进位）", () => {
    expect(formatElapsedHms(25 * 3600)).toBe("25:00:00");
  });

  test("负数（startTime 在未来/时钟漂移）按 0", () => {
    expect(formatElapsedHms(-10)).toBe("00:00:00");
  });
});
