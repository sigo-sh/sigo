import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const hash = (data) => `sha256:${createHash("sha256").update(data).digest("hex").slice(0, 16)}`;

export const isBoardName = (name) => /^[A-Za-z][A-Za-z0-9_-]*$/.test(name);

/**
 * 逐张检查规格是否对应当前源码，并列出应对照的状态截图。截图是 `pnpm design:render` 的构建产物，
 * 不登记也不提交；预检只给出渲染命令，设备与平台可用性必须另行实测。
 */
export function designPreflight(root, boards) {
  const lines = [];
  for (const board of boards) {
    if (!isBoardName(board)) throw new Error(`非法画板名：${board}`);
    const specFile = join(root, "docs/design/export", `${board}.spec.md`);
    const sourceFile = join(root, "docs/design", `${board}.dc.html`);
    if (!existsSync(specFile) || !existsSync(sourceFile)) {
      lines.push(`${board}：规格或源码缺失`);
      continue;
    }
    const spec = readFileSync(specFile, "utf8");
    const specHash = spec.match(/源码哈希：`(sha256:[0-9a-f]{16})`/)?.[1];
    const sourceHash = hash(readFileSync(sourceFile));
    const files = [...spec.matchAll(new RegExp(`\\x60${board}/([\\w.-]+\\.png)\\x60`, "g"))].map(
      (match) => match[1],
    );
    lines.push(
      `${board}：源码 ${sourceHash}；规格${specHash === sourceHash ? "匹配" : "不匹配，先 pnpm design:generate"}`,
    );
    lines.push(
      files.length > 0
        ? `  ${files.length} 张状态截图：pnpm design:render ${board}（生成到 docs/design/export/${board}/）`
        : "  状态清单缺失，需检查规格和 manifest",
    );
  }
  lines.push("设备与平台可用性：未核实，按验收流程实测。", "渲染出画板截图不等同视觉验收通过。");
  return `${lines.join("\n")}\n`;
}

/** 从票面点名的现有画板取预检范围，未点名时由执行者确认。 */
export function ticketPreflight(root, issue) {
  const design = join(root, "docs/design");
  const text = `${issue.title ?? ""}\n${issue.description ?? ""}`;
  const words = new Set(text.match(/[A-Za-z][A-Za-z0-9_-]*/g));
  const boards = existsSync(design)
    ? readdirSync(design)
        .filter((file) => file.endsWith(".dc.html"))
        .map((file) => file.slice(0, -".dc.html".length))
        .filter((board) => words.has(board))
    : [];
  const manual = /人工验收|人工对照|肉眼|Herdr App|同刷新率|真机|并排对照/.test(text);
  const designReview = boards.length > 0 || /画板|设计稿|参考\s*PNG/.test(text);
  return { boards, plan: manual || designReview, designReview };
}
