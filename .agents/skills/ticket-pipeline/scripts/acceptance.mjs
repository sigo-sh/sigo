// AC 小节的边界与勾选：audit-report.mjs 数框、close.mjs 勾框，共用同一个边界判定。
// AC 小节 = 从标题含 Acceptance / 验收 / AC 的那行，到下一个同级或更高级标题；找不到该小节就退回全文。
// 合入闸 AC（「pnpm check 绿」「CI ci-ok 绿」）不归子票：子 session 只跑本票相关测试，
// 编排者在第 5 步合 develop 前跑本地 pnpm check，绿了用 tick-gate.mjs 统一勾。
// 所以 close.mjs 不勾、audit 不把它算缺项。

const HEADING = /^#{1,6}\s/;
const UNCHECKED = /^(\s*[-*]\s)\[ \]/;
const MERGE_GATE = /pnpm check|ci-ok/i;

/** 这一行 AC 是不是合入闸（由编排者第 5 步统一勾，不归子票）。 */
export function isMergeGate(line) {
  return MERGE_GATE.test(line);
}

/** AC 小节在行数组里的 [起, 止)（不含标题行）。 */
function acceptanceRange(lines) {
  const start = lines.findIndex((line) => /^#{1,6}\s.*(acceptance|验收|\bAC\b)/i.test(line));
  if (start < 0) return [0, lines.length];
  const level = lines[start].match(/^#+/)[0].length;
  const end = lines.findIndex(
    (line, index) => index > start && HEADING.test(line) && line.match(/^#+/)[0].length <= level,
  );
  return [start + 1, end < 0 ? lines.length : end];
}

export function acceptanceSection(description) {
  const lines = description.split("\n");
  const [start, end] = acceptanceRange(lines);
  return lines.slice(start, end).join("\n");
}

/**
 * 把 AC 小节内的 `- [ ]` 改成 `- [x]`，小节外逐字不动。返回 { description, ticked }。
 * `only: "ticket"`（默认）跳过合入闸行；`only: "gate"` 只勾合入闸行（tick-gate.mjs 用）。
 */
export function tickAcceptance(description, { only = "ticket" } = {}) {
  const lines = description.split("\n");
  const [start, end] = acceptanceRange(lines);
  let ticked = 0;
  for (let index = start; index < end; index++) {
    if (UNCHECKED.test(lines[index]) && isMergeGate(lines[index]) === (only === "gate")) {
      lines[index] = lines[index].replace(UNCHECKED, "$1[x]");
      ticked++;
    }
  }
  return { description: lines.join("\n"), ticked };
}
