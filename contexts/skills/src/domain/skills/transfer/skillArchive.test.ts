import { deflateSync, strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";

import {
  crc32,
  readSkillArchive,
  SKILL_ARCHIVE_MAX_ENTRIES,
  SKILL_ARCHIVE_MAX_UNPACKED_BYTES,
} from "./skillArchive";

// 手搓 zip：fflate 的 zipSync 设不了加密位、谎报大小与 Unix 文件类型的组合，安全用例要逐字段控制。
interface FixtureEntry {
  readonly name: string;
  readonly data?: Uint8Array;
  /** 缺省 deflate。 */
  readonly method?: 0 | 8 | 99;
  readonly flags?: number;
  /** Unix mode（高 16 位外部属性），带上即 versionMadeBy = Unix。 */
  readonly unixMode?: number;
  /** 谎报的解压大小（缺省如实）。 */
  readonly declaredSize?: number;
  readonly crc?: number;
}

function buildZip(entries: readonly FixtureEntry[]): Uint8Array {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = strToU8(entry.name);
    const raw = entry.data ?? new Uint8Array(0);
    const method = entry.method ?? 8;
    const payload = method === 8 ? deflateSync(raw) : raw;
    const crc = entry.crc ?? crc32(raw);
    const size = entry.declaredSize ?? raw.byteLength;
    const local = new Uint8Array(30 + name.byteLength + payload.byteLength);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, entry.flags ?? 0x0800, true);
    lv.setUint16(8, method, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, payload.byteLength, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, name.byteLength, true);
    local.set(name, 30);
    local.set(payload, 30 + name.byteLength);
    const central = new Uint8Array(46 + name.byteLength);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, entry.unixMode === undefined ? 20 : (3 << 8) | 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, entry.flags ?? 0x0800, true);
    cv.setUint16(10, method, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, payload.byteLength, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, name.byteLength, true);
    cv.setUint32(38, ((entry.unixMode ?? 0) << 16) >>> 0, true);
    cv.setUint32(42, offset, true);
    central.set(name, 46);
    locals.push(local);
    centrals.push(central);
    offset += local.byteLength;
  }
  const cdSize = centrals.reduce((sum, part) => sum + part.byteLength, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + cdSize + 22);
  let cursor = 0;
  for (const part of [...locals, ...centrals, eocd]) {
    out.set(part, cursor);
    cursor += part.byteLength;
  }
  return out;
}

const SKILL_MD = strToU8("---\nname: a\ndescription: b\n---\n\nBody.\n");

describe("readSkillArchive（ADR-0307 §2 压缩包安全）", () => {
  it("正常包：stored 与 deflate 都解得出，目录条目不出现", () => {
    const result = readSkillArchive(
      buildZip([
        { name: "a/", method: 0 },
        { name: "a/SKILL.md", data: SKILL_MD },
        { name: "a/references/x.md", data: strToU8("ref"), method: 0 },
      ]),
    );
    expect(result).toEqual({
      ok: true,
      files: [
        { path: "a/SKILL.md", bytes: SKILL_MD },
        { path: "a/references/x.md", bytes: strToU8("ref") },
      ],
    });
  });

  it("fflate zipSync 打的包（导出物同款）读得出", () => {
    const result = readSkillArchive(zipSync({ "a/SKILL.md": SKILL_MD }));
    expect(result).toMatchObject({ ok: true, files: [{ path: "a/SKILL.md" }] });
  });

  it("路径穿越：`..`、绝对路径、盘符、反斜杠、`.` 段一律拒", () => {
    for (const name of [
      "../SKILL.md",
      "a/../../etc/passwd",
      "/etc/passwd",
      "C:/x.md",
      "a\\..\\x.md",
      "./SKILL.md",
      "a//b.md",
    ]) {
      expect(readSkillArchive(buildZip([{ name, data: SKILL_MD }])), name).toEqual({
        ok: false,
        issue: "unsafe_path",
      });
    }
  });

  it("符号链接（及 FIFO 等特殊文件）拒", () => {
    expect(
      readSkillArchive(
        buildZip([{ name: "SKILL.md", data: strToU8("/etc/passwd"), unixMode: 0o120777 }]),
      ),
    ).toEqual({ ok: false, issue: "symlink" });
    expect(
      readSkillArchive(buildZip([{ name: "fifo", data: new Uint8Array(0), unixMode: 0o010644 }])),
    ).toEqual({ ok: false, issue: "symlink" });
    // 普通文件的 Unix mode 不误伤
    expect(
      readSkillArchive(buildZip([{ name: "SKILL.md", data: SKILL_MD, unixMode: 0o100644 }])),
    ).toMatchObject({ ok: true });
  });

  it("加密条目拒：传统加密位、强加密位、AES 方法 99", () => {
    for (const entry of [
      { name: "SKILL.md", data: SKILL_MD, flags: 0x0801 },
      { name: "SKILL.md", data: SKILL_MD, flags: 0x0840 },
      { name: "SKILL.md", data: SKILL_MD, method: 99 as const },
    ]) {
      expect(readSkillArchive(buildZip([entry]))).toEqual({ ok: false, issue: "encrypted" });
    }
  });

  it("压缩炸弹：声明总量超 1 MB、压缩比异常、谎报大小（实际解出更多）一律拒", () => {
    const zeros = new Uint8Array(SKILL_ARCHIVE_MAX_UNPACKED_BYTES + 1);
    expect(readSkillArchive(buildZip([{ name: "SKILL.md", data: zeros }]))).toEqual({
      ok: false,
      issue: "too_large",
    });
    // 512 KB 的 0 压到几百字节：压缩比远超 100
    expect(
      readSkillArchive(buildZip([{ name: "SKILL.md", data: new Uint8Array(512 * 1024) }])),
    ).toEqual({ ok: false, issue: "compression_ratio" });
    // 中央目录谎称 10 字节，实际解出 3000 字节：流式解压超声明即中止
    const lying = new Uint8Array(3000).fill(65);
    expect(
      readSkillArchive(buildZip([{ name: "SKILL.md", data: lying, declaredSize: 10 }])),
    ).toEqual({ ok: false, issue: "compression_ratio" });
  });

  it("条目超 64 拒（目录条目也算）", () => {
    const entries = Array.from({ length: SKILL_ARCHIVE_MAX_ENTRIES + 1 }, (_, i) => ({
      name: `d${String(i)}/`,
      method: 0 as const,
    }));
    expect(readSkillArchive(buildZip(entries))).toEqual({ ok: false, issue: "too_many_entries" });
    expect(readSkillArchive(buildZip(entries.slice(0, SKILL_ARCHIVE_MAX_ENTRIES)))).toMatchObject({
      ok: true,
    });
  });

  it("不是 zip、重名（不分大小写）、CRC 不符、不认识的压缩方法", () => {
    expect(readSkillArchive(SKILL_MD)).toEqual({ ok: false, issue: "not_a_zip" });
    expect(
      readSkillArchive(
        buildZip([
          { name: "SKILL.md", data: SKILL_MD },
          { name: "skill.md", data: SKILL_MD },
        ]),
      ),
    ).toEqual({ ok: false, issue: "duplicate_entry" });
    expect(readSkillArchive(buildZip([{ name: "SKILL.md", data: SKILL_MD, crc: 1 }]))).toEqual({
      ok: false,
      issue: "corrupt",
    });
    const bzip2 = buildZip([{ name: "SKILL.md", data: SKILL_MD, method: 0 }]);
    // 把中央目录里的方法改成 12（bzip2）
    const view = new DataView(bzip2.buffer);
    const cd = view.getUint32(bzip2.byteLength - 6, true);
    view.setUint16(cd + 10, 12, true);
    expect(readSkillArchive(bzip2)).toEqual({ ok: false, issue: "unsupported_compression" });
  });
});
