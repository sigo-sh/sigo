import { describe, expect, it } from "vitest";

import { BACKUP_QUIZ_SIZE, pickQuizPositions } from "./backupQuiz";

describe("pickQuizPositions", () => {
  it("12 词抽 3 个：不重复、在范围内、升序", () => {
    for (let run = 0; run < 200; run += 1) {
      const positions = pickQuizPositions(12);
      expect(positions).toHaveLength(BACKUP_QUIZ_SIZE);
      expect(new Set(positions).size).toBe(BACKUP_QUIZ_SIZE);
      expect(positions.every((p) => Number.isInteger(p) && p >= 0 && p < 12)).toBe(true);
      expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    }
  });

  it("随机源可注入（可复现）；随机源取到边界值也不越界", () => {
    expect(pickQuizPositions(12, 3, () => 0)).toEqual([0, 1, 2]);
    const high = pickQuizPositions(12, 3, () => 0.999999);
    expect(high).toHaveLength(3);
    expect(high.every((p) => p >= 0 && p < 12)).toBe(true);
  });

  it("词数少于题数时只抽现有的", () => {
    expect(pickQuizPositions(2, 3, () => 0)).toEqual([0, 1]);
  });
});
