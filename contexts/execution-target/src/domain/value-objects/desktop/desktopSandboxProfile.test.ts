import { describe, expect, it } from "vitest";

import { desktopProtectedPathMatch, desktopSandboxProfile } from "./desktopSandboxProfile";

const HOME = "/Users/alice";
const AS = `${HOME}/Library/Application Support`;
const input = {
  appBundles: ["/Applications/Sigla.app", "/Applications/Sigla Testnet.app"],
  userDataDirs: [`${AS}/Sigla`, `${AS}/Sigla Testnet`],
  chromeDataRoot: `${AS}/Google/Chrome`,
  extensionIds: ["pcflfndmpelhmmoddkcdideaikohebgb"],
  nativeMessagingManifests: [`${AS}/Google/Chrome/NativeMessagingHosts/pro.sigla.relay.json`],
  socketDirs: [`${AS}/Sigla/relay`],
  appleEventTargets: ["pro.sigla.desktop", "pro.sigla.desktop.testnet"],
  allowedExecutables: [
    "/Applications/Sigla.app/Contents/Resources/app.asar.unpacked/native/sigla-files",
  ],
};

describe("H2 黑名单 profile 生成（SIGLA-2254，规格 §5.2，ADR-0274 §6 / ADR-0277 §9）", () => {
  const profile = desktopSandboxProfile(input);

  it("allow default 起手", () => {
    expect(profile.split("\n").slice(0, 2)).toEqual(["(version 1)", "(allow default)"]);
  });

  it("Sigla.app 拒读写且拒 process-exec（只拒读写挡不住 exec Sigla main）", () => {
    expect(profile).toContain(
      '(deny file-read* file-write* process-exec (subpath "/Applications/Sigla.app") (subpath "/Applications/Sigla Testnet.app"))',
    );
  });

  it("两个网络的 userData 都在", () => {
    expect(profile).toContain(`(subpath "${AS}/Sigla")`);
    expect(profile).toContain(`(subpath "${AS}/Sigla Testnet")`);
  });

  it("不拒 Keychain 与 /usr/bin/security", () => {
    expect(profile).not.toContain("Keychains");
    expect(profile).not.toContain("/usr/bin/security");
  });

  it("Unix socket 另拒 network-outbound（只拒文件读写挡不住 connect），Apple Event 拒 Sigla", () => {
    expect(profile).toContain(`(remote unix-socket (subpath "${AS}/Sigla/relay"))`);
    expect(profile).toContain('(appleevent-destination "pro.sigla.desktop.testnet")');
  });

  it("扩展数据按 id 正则拒；Native Messaging 清单只拒写", () => {
    expect(profile).toContain(
      '(regex "^/Users/alice/Library/Application Support/Google/Chrome/.*pcflfndmpelhmmoddkcdideaikohebgb")',
    );
    expect(profile).toContain(
      `(deny file-write* (literal "${input.nativeMessagingManifests[0]}"))`,
    );
  });

  it("受保护路径的每级上级目录拒改名 / 删除（防把 userData 挪出 subpath）；不含根目录", () => {
    const line = profile.split("\n").find((item) => item.startsWith("(deny file-write-unlink"));
    expect(line).toContain(`(literal "${AS}")`);
    expect(line).toContain('(literal "/Users/alice/Library")');
    expect(line).toContain('(literal "/Users/alice")');
    expect(line).toContain('(literal "/Applications")');
    expect(line).toContain(`(literal "${AS}/Google/Chrome/NativeMessagingHosts")`);
    expect(line).not.toContain('(literal "/")');
  });

  it("文件 helper 是最后一条 allow：只放开它自己", () => {
    const lines = profile.split("\n");
    expect(lines.at(-1)).toBe(
      `(allow file-read* process-exec (literal "${input.allowedExecutables[0]}"))`,
    );
  });

  it("路径里的引号与反斜杠被转义，注入不了新规则", () => {
    const evil = desktopSandboxProfile({
      ...input,
      userDataDirs: ['/x") (allow default) ("'],
    });
    expect(evil).toContain('(subpath "/x\\") (allow default) (\\"")');
  });

  it("不认识的扩展 id 不进正则", () => {
    expect(desktopSandboxProfile({ ...input, extensionIds: [".*"] })).not.toContain("regex");
  });
});

describe("进程内预判（blocked_protected_path）", () => {
  it("Sigla.app / userData 本身与其下都命中；相邻同前缀目录不命中", () => {
    expect(desktopProtectedPathMatch("/Applications/Sigla.app", input)).toBe(true);
    expect(desktopProtectedPathMatch("/Applications/Sigla.app/Contents/MacOS/Sigla", input)).toBe(
      true,
    );
    expect(desktopProtectedPathMatch(`${AS}/Sigla/agent-keys.json`, input)).toBe(true);
    expect(desktopProtectedPathMatch(`${AS}/Sigla Testnet/x`, input)).toBe(true);
    expect(desktopProtectedPathMatch(`${AS}/SiglaX/x`, input)).toBe(false);
    expect(desktopProtectedPathMatch(`${HOME}/Documents/a.txt`, input)).toBe(false);
  });

  it("不分大小写（APFS 缺省）", () => {
    expect(desktopProtectedPathMatch(`${AS.toLowerCase()}/sigla/x`, input)).toBe(true);
  });

  it("Chrome 下含扩展 id 的路径命中，其余 Chrome 数据不命中", () => {
    expect(
      desktopProtectedPathMatch(
        `${AS}/Google/Chrome/Default/Local Extension Settings/pcflfndmpelhmmoddkcdideaikohebgb/000.log`,
        input,
      ),
    ).toBe(true);
    expect(desktopProtectedPathMatch(`${AS}/Google/Chrome/Default/History`, input)).toBe(false);
  });
});
