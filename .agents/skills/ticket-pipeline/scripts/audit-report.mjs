// audit 五项的纯判定：吃提交列表、工作区脏行、tracker.mjs 规整后的单票，吐 { text, exitCode }。
// 判据与措辞见 audit.mjs 头注释与 references/audit.md。

import { acceptanceSection, isMergeGate } from "./acceptance.mjs";

// 证据 comment 里的实测产物：截图 / 录像路径，或 Sigla Pages 证据页链接
const MEDIA_EVIDENCE = /\.(png|jpe?g|gif|webp|mp4|mov|webm)\b|pages\.sigla\.pro\//i;

/** 壳的界面源码（测试 / gallery 除外）：改了它就是改了用户可见行为，证据须带实测产物。 */
export const isUiFile = (file) =>
  /^apps\/(mobile|web|desktop)\/(src|app)\/.*\.(tsx|css)$/.test(file) &&
  !/\.(test|spec|gallery)\.tsx$/.test(file);

/**
 * touchesUi：本票提交改了壳的界面文件（audit.mjs 判定），此时证据 comment 须带截图 / 录像。
 * tracker 停在 in_review = 实现者验不了、交人验收（ADR-0314），记 ⚠ 不算缺项，由编排者列进人工验收清单。
 */
export function auditReport({
  id,
  gitOnly,
  commits,
  dirty,
  issue,
  trackerName,
  touchesUi = false,
}) {
  const checks = [
    {
      ok: commits.length > 0,
      label: `提交：${commits.map((commit) => `${commit.short} ${commit.subject}`).join(" | ") || "无（标题带票号的非 merge 提交）"}`,
      nudge: `按票面完成后 commit（不 push），提交标题带 ${id}`,
    },
    {
      ok: dirty.length === 0,
      label: `工作区：${dirty.length === 0 ? "干净" : `${dirty.length} 处未提交 ${dirty.slice(0, 3).join("; ")}`}`,
      nudge: "工作区还有未提交改动：属于本票的提交掉，临时产物删掉，然后报告",
    },
  ];

  let evidence;
  let hasMedia = false;
  let evidenceComments = [];
  if (!gitOnly) {
    const ac = acceptanceSection(issue.description);
    const checked = (ac.match(/^\s*[-*] \[[xX]\]/gm) ?? []).length;
    // 合入闸 AC 留给编排者第 5 步（acceptance.mjs 头注释），不算子票缺项
    const openBoxes = ac.match(/^\s*[-*] \[ \].*$/gm) ?? [];
    const gated = openBoxes.filter(isMergeGate).length;
    const unchecked = openBoxes.length - gated;
    // 证据 comment 可能拆成多条（首条写收尾证据、次条补截图）：扫所有含提交 sha 的 comment。
    evidenceComments = issue.comments.filter((comment) =>
      commits.some((commit) => comment.body.includes(commit.full.slice(0, 7))),
    );
    evidence = evidenceComments[0];
    hasMedia = evidenceComments.some((comment) => MEDIA_EVIDENCE.test(comment.body));
    checks.push(
      {
        ok: unchecked === 0 && checked > 0,
        label: `AC：已勾 ${checked} / 未勾 ${unchecked}${gated > 0 ? `（另有 ${gated} 条合入闸留到第 5 步 tick-gate）` : ""}`,
        nudge: `${trackerName} ${id} 还有 ${unchecked} 条 AC 没勾：逐条核对，做到的勾上，做不到的在证据 comment 里写成偏差`,
      },
      {
        ok: evidence !== undefined,
        label: `证据 comment：${evidence ? `有（${evidence.createdAt ?? ""}）` : "没找到含本票提交 sha 的 comment"}`,
        nudge: `在 ${trackerName} ${id} 发证据 comment：提交 sha、测试结果、实测截图路径、偏差与未覆盖`,
      },
    );
    if (touchesUi && evidence)
      checks.push({
        ok: hasMedia,
        label: `实测证据：${hasMedia ? "有截图 / 录像" : "改了界面，证据 comment 里没有截图或录像路径"}`,
        nudge: `改了界面：用 /verify（web）或 /verify-mobile（mobile）实测，把截图或录像路径追加进 ${trackerName} ${id} 的证据 comment；实测不了的写进偏差小节`,
      });
    const handedOff = issue.statusCategory === "in_review";
    checks.push({
      ok: issue.statusCategory === "done" || handedOff,
      warn: handedOff,
      label: `状态：${issue.stateName}${handedOff ? "（交人验收：列进第 6 步人工验收清单）" : ""}`,
      nudge: `把 ${trackerName} ${id} 状态推到 Done`,
    });
  }

  let text = "";
  for (const check of checks)
    text += `${check.ok ? (check.warn ? "⚠" : "✓") : "✗"} ${check.label}\n`;
  const missing = checks.filter((check) => !check.ok);
  if (missing.length > 0)
    text += `\n补发（单行）：${missing.map((check) => check.nudge).join("；")}\n`;

  if (evidence) {
    // 小节标题有两种写法：`## 偏差` 与整行加粗的 `**偏差 / 待定**`；优先取带偏差小节的那条
    const deviationComment =
      evidenceComments.find((comment) => /偏差|未覆盖|遗留|deviation/i.test(comment.body)) ??
      evidence;
    const at = deviationComment.body.search(/^(#{2,4}\s*|\*\*).*(偏差|未覆盖|遗留|deviation)/im);
    text +=
      at >= 0
        ? `\n--- 偏差 / 遗留（转下游票）---\n${deviationComment.body.slice(at).trim()}\n`
        : "\n（证据 comment 里没有「偏差 / 未覆盖 / 遗留」小节）\n";
  }
  return { text, exitCode: missing.length > 0 ? 1 : 0 };
}
