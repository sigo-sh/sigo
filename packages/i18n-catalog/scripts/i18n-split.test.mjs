import { describe, expect, it } from "vitest";

import { GENERATED_BANNER, shellsForOrigin, splitCatalog } from "./i18n-split.mjs";

const SOURCE = `msgid ""
msgstr ""
"Language: zh-CN\\n"

#: apps/web/src/a.tsx:1
msgid "Web only"
msgstr "仅网页"

#: apps/mobile/src/b.tsx:2
#: apps/mobile/app/c.tsx:3
msgid "Mobile only"
msgstr "仅手机"

#: contexts/bot/src/d.ts:4
msgid "Shared"
msgstr "共享"

#: apps/web/src/e.tsx:5
#: apps/mobile/src/e.tsx:6
msgctxt "dialog-action"
msgid "Close"
msgstr "关闭"

#: apps/web/src/f.tsx:7
#~ msgid "Gone"
#~ msgstr "旧"
`;

const ids = (text) => [...text.matchAll(/^msgid "(.+)"$/gm)].map((m) => m[1]);

describe("splitCatalog", () => {
  const out = splitCatalog(SOURCE, { locale: "zh-CN", sourceLocale: "en-US" });

  it("按引用前缀分发，contexts/packages 进两边", () => {
    expect(ids(out.web)).toEqual(["Web only", "Shared", "Close"]);
    expect(ids(out.mobile)).toEqual(["Mobile only", "Shared", "Close"]);
  });

  it("保留 msgctxt 与译文", () => {
    expect(out.mobile).toContain('msgctxt "dialog-action"\nmsgid "Close"\nmsgstr "关闭"');
  });

  it("obsolete 条目不进运行时", () => {
    expect(out.web).not.toContain("Gone");
  });

  it("文件头注明生成物，并沿用源 catalog 的头部", () => {
    expect(out.web.startsWith(`# ${GENERATED_BANNER[0]}`)).toBe(true);
    expect(out.web).toContain('"Language: zh-CN\\n"');
  });

  it("引用不落在任何壳的激活条目直接抛错", () => {
    const orphan = `msgid ""\nmsgstr ""\n\n#: scripts/x.mjs:1\nmsgid "Orphan"\nmsgstr ""\n`;
    expect(() => splitCatalog(orphan, { locale: "zh-CN", sourceLocale: "en-US" })).toThrow(
      /不落在任何壳/,
    );
  });
});

describe("shellsForOrigin", () => {
  it.each([
    ["apps/web/src/x.tsx", ["web"]],
    ["apps/mobile/app/x.tsx", ["mobile"]],
    ["packages/widgets/src/x.tsx", ["web", "mobile"]],
    ["tooling/foo/src/x.ts", ["web", "mobile"]],
    ["apps/server/src/x.ts", []],
  ])("%s → %j", (file, shells) => {
    expect(shellsForOrigin(file)).toEqual(shells);
  });
});
