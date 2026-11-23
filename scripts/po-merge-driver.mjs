#!/usr/bin/env node
// Lingui .po 的 git 合并驱动：按词条（msgctxt + msgid）三方合并，而不是按行。
//
// 按行合并在 .po 上几乎必冲突（两边各加一批词条就落在相邻行），git 自带的 union 又会造出重复 msgid、
// 把 `#:` 引用行拆到别的词条上。本驱动把 .po 当词条集合：
//   - 只有一边改了的词条取那一边；两边都加 / 都改且结果不同时，有译文的一边胜；两边都有不同译文才算真冲突
//     （写冲突标记、退出码 1，交给人裁）。
//   - 一边删除、另一边没改的词条随删除；另一边改了则保留。
// `#:` 引用行沿用胜出那一边，合并后跑 `pnpm i18n:extract` 刷新引用与排序、重新生成两壳 .po。
//
// git 调用：driver %O %A %B %P（base / ours（就地写回结果）/ theirs / 路径）。注册见 scripts/git-merge-drivers.mjs。
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const STRING_RUN = String.raw`((?:"(?:[^"\\]|\\.)*"\s*\n?)+)`;
const MSGCTXT = new RegExp(String.raw`^msgctxt ${STRING_RUN}`, "m");
const MSGID = new RegExp(String.raw`^msgid ${STRING_RUN}`, "m");
const MSGSTR = new RegExp(String.raw`^msgstr ${STRING_RUN}`, "m");

/** 解析出 { header, entries: Map<key, block>, order: key[] }；废弃词条（#~）按整块文本做键。 */
export function parsePo(text) {
  const blocks = text
    .replace(/\r\n/g, "\n")
    .split(/\n[ \t]*\n/)
    .map((block) => block.replace(/^\n+|\n+$/g, ""))
    .filter((block) => block.trim() !== "");
  let header = "";
  const entries = new Map();
  const order = [];
  for (const block of blocks) {
    const key = entryKey(block);
    if (key === "\u0000header") {
      header ||= block;
      continue;
    }
    if (entries.has(key)) continue; // 输入自身已有重复：保留首个，交给重复闸报出
    entries.set(key, block);
    order.push(key);
  }
  return { header, entries, order };
}

export function entryKey(block) {
  const msgid = MSGID.exec(block);
  if (msgid === null) return `\u0000raw\u0000${block}`;
  const msgctxt = MSGCTXT.exec(block);
  const id = normalizeString(msgid[1]);
  const ctx = msgctxt === null ? "" : normalizeString(msgctxt[1]);
  if (id === "" && ctx === "") return "\u0000header";
  return `${ctx}\u0004${id}`;
}

function normalizeString(run) {
  return run
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.slice(1, -1))
    .join("");
}

/** 去掉 `#:` 引用行后的语义内容：引用行漂移不算改动。 */
function semantic(block) {
  return block
    .split("\n")
    .filter((line) => !line.startsWith("#:"))
    .join("\n");
}

function translated(block) {
  const msgstr = MSGSTR.exec(block);
  return msgstr !== null && normalizeString(msgstr[1]) !== "";
}

/** 三方合并，返回 { text, conflicts }。 */
export function mergePo(baseText, oursText, theirsText) {
  const base = parsePo(baseText);
  const ours = parsePo(oursText);
  const theirs = parsePo(theirsText);
  const keys = [...ours.order, ...theirs.order.filter((key) => !ours.entries.has(key))];
  const out = [];
  let conflicts = 0;
  for (const key of keys) {
    const b = base.entries.get(key);
    const o = ours.entries.get(key);
    const t = theirs.entries.get(key);
    if (o === undefined) {
      // 只在 theirs：我方删了（base 有）且对方没改 → 随删除；否则对方新增 / 改过 → 保留
      if (b !== undefined && semantic(b) === semantic(t)) continue;
      out.push(t);
      continue;
    }
    if (t === undefined) {
      if (b !== undefined && semantic(b) === semantic(o)) continue;
      out.push(o);
      continue;
    }
    if (semantic(o) === semantic(t)) {
      out.push(o);
      continue;
    }
    if (b !== undefined && semantic(b) === semantic(o)) {
      out.push(t);
      continue;
    }
    if (b !== undefined && semantic(b) === semantic(t)) {
      out.push(o);
      continue;
    }
    // 两边都改了：有译文的一边胜；都有且不同才是真冲突
    if (!translated(o) && translated(t)) {
      out.push(t);
      continue;
    }
    if (translated(o) && !translated(t)) {
      out.push(o);
      continue;
    }
    conflicts += 1;
    out.push(`<<<<<<< ours\n${o}\n=======\n${t}\n>>>>>>> theirs`);
  }
  const header = ours.header || theirs.header;
  const text = `${[header, ...out].filter(Boolean).join("\n\n")}\n`;
  return { text, conflicts };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [basePath, oursPath, theirsPath, displayPath = oursPath] = process.argv.slice(2);
  const read = (file) => fs.readFileSync(file, "utf8");
  const { text, conflicts } = mergePo(read(basePath), read(oursPath), read(theirsPath));
  fs.writeFileSync(oursPath, text);
  if (conflicts > 0) {
    process.stderr.write(
      `po-merge: ${displayPath} 有 ${conflicts} 条词条两边译文不同，已写冲突标记\n`,
    );
    process.exit(1);
  }
}
