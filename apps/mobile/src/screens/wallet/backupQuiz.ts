// 手抄备份抽查的位置（SIGLA-1483，spec US 11）：从 `wordCount` 个词里随机抽 `count` 个不重复的位置（0 起，升序）。
// 位置不是秘密——词在原生侧比对，JS 只决定「考哪几个」——故用可注入的普通随机源，测试可复现。
export const BACKUP_QUIZ_SIZE = 3;

export function pickQuizPositions(
  wordCount: number,
  count: number = BACKUP_QUIZ_SIZE,
  random: () => number = Math.random,
): number[] {
  const pool = Array.from({ length: wordCount }, (_, index) => index);
  const take = Math.min(count, wordCount);
  // Fisher–Yates 前 `take` 步。
  for (let i = 0; i < take; i += 1) {
    const j = i + Math.floor(random() * (pool.length - i));
    const picked = pool[j];
    const displaced = pool[i];
    if (picked === undefined || displaced === undefined) break;
    pool[i] = picked;
    pool[j] = displaced;
  }
  return pool.slice(0, take).sort((a, b) => a - b);
}
