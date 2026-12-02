import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const hash = (data) => `sha256:${createHash("sha256").update(data).digest("hex").slice(0, 16)}`;

export const isBoardName = (name) => /^[A-Za-z][A-Za-z0-9_-]*$/.test(name);

/** 逐张检查已生成的规格、画板版本与截图登记；画布与设备权限必须另行实测。 */
export function designPreflight(root, boards) {
  const lines = [];
  for (const board of boards) {
    if (!isBoardName(board)) throw new Error(`非法画板名：${board}`);
    const dir = join(root, "docs/design/export", board);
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
    let records = [];
    try {
      const record = JSON.parse(readFileSync(join(dir, "shots.json"), "utf8"));
      if (record.board === board && Array.isArray(record.shots)) records = record.shots;
    } catch {
      // 缺失或损坏的登记不能作为参考图证据。
    }
    lines.push(
      `${board}：源码 ${sourceHash}；规格${specHash === sourceHash ? "匹配" : "不匹配或未登记"}`,
    );
    if (!files.length) lines.push("  状态清单缺失，需检查规格和 manifest");
    for (const file of files) {
      const png = join(dir, file);
      const record = records.find((item) => item.file === file);
      let status = "缺 PNG";
      if (existsSync(png)) {
        status =
          record && record.source === sourceHash && record.png === hash(readFileSync(png))
            ? "已登记且源码匹配"
            : "未登记、文件变化或源码过期";
      }
      lines.push(`  ${file}：${status}`);
    }
  }
  lines.push(
    "画布权限、画布 token 版本和设备可用性：未核实，按验收流程实测。",
    "图片登记匹配不等同视觉验收通过。",
  );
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
