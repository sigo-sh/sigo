// H2 黑名单沙箱的 Seatbelt profile（规格 `docs/bot/desktop-node.md` §5.2，ADR-0274 §6 / ADR-0277 §9 / ADR-0275 §6，SIGLA-2254）：
// 文件 helper 与命令都在每次现起的 `sandbox-exec` 子进程里跑，profile 只挡 Sigla 自己——
//
// - `(allow default)` 起手：用户整台电脑照常可读写、可联网；
// - Sigla.app：`file-read* file-write* process-exec`（🔴 只拒读写挡不住 exec Sigla main 静默读 Safe Storage，SIGLA-2240 §3.1）；
// - 两个网络的 Sigla userData、Sigla Chrome 扩展的数据目录、Chrome 的 Native Messaging 清单（改了它 Chrome 就会拉起别的程序冒充 relay）；
// - Sigla 的本地 socket：🔴 实测只拒文件读写挡不住 `connect()` 到 Unix socket，须另拒 `network-outbound (remote unix-socket …)`；
// - 向 Sigla 发 Apple Event；
// - 🔴 受保护路径的**每一级上级目录**拒 `file-write-unlink`（改名 / 删除）：Seatbelt 按路径判，把 `Application Support` 改个名，
//   userData 就从 `subpath` 底下挪出去了（SIGLA-2254 review 实测可读到）。在这些目录里新建 / 改普通文件不受影响；
// - **不拒** `~/Library/Keychains` 与 `/usr/bin/security`（ADR-0277 §9：用户 CLI 的登录态要能用；Sigla 自己的 Safe Storage
//   条目由 Keychain ACL + partition 与 main 防换钥守）。
//
// Seatbelt 按真实路径（vnode）判，符号链接 / firmlink 绕不过；执行器的进程内预判（`desktopProtectedPathMatch`）只是让
// 命中的请求不弹确认就回 `blocked_protected_path`，沙箱是兜底。纯函数，零依赖：经 `/server` 门进执行器。

export interface DesktopSandboxProfileInput {
  /** Sigla.app 包（正在跑的那一个 + 两个网络的标准安装位置），全部拒读写与 exec。 */
  readonly appBundles: readonly string[];
  /** 两个网络的 userData 目录（relay socket 也在里面）。 */
  readonly userDataDirs: readonly string[];
  /** Chrome 用户数据根（`~/Library/Application Support/Google/Chrome`）：其下含扩展 id 的路径一律拒读写。 */
  readonly chromeDataRoot: string;
  readonly extensionIds: readonly string[];
  /** Chrome Native Messaging 宿主清单文件（只拒写：Chrome 自己要读，读到也没有秘密）。 */
  readonly nativeMessagingManifests: readonly string[];
  /** Sigla 的 Unix socket 所在目录（relay 与执行器）。 */
  readonly socketDirs: readonly string[];
  /** 不许发 Apple Event 的 bundle id（两个网络的 Sigla）。 */
  readonly appleEventTargets: readonly string[];
  /** Sigla.app 里唯一放行的可执行文件（文件 helper）：沙箱要 exec 它，但它跑起来同样受本 profile 约束。 */
  readonly allowedExecutables: readonly string[];
}

/** Chrome 扩展 id 的形状（32 个 a–p）：profile 与预判同一个判据，别的串不进正则也不参与比对。 */
const EXTENSION_ID = /^[a-p]{32}$/;

/** SBPL 字符串字面量：反斜杠与双引号转义。 */
function sbplString(value: string): string {
  return `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

/** 正则里的字面量部分（POSIX ERE 元字符全转义）。 */
function regexLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 去掉结尾斜杠（根 `/` 不动）：`subpath` 与预判都按「等于或在其下」比。 */
function trimSlash(path: string): string {
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}

/** 一个路径的全部上级目录（不含 `/` 与它自己）：`/a/b/c` → `/a`、`/a/b`。 */
function ancestorsOf(path: string): string[] {
  const parts = trimSlash(path)
    .split("/")
    .filter((part) => part !== "");
  return parts.slice(0, -1).map((_, index) => `/${parts.slice(0, index + 1).join("/")}`);
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values.filter((value) => value !== "").map(trimSlash))];
}

/** 生成 profile 文本（`sandbox-exec -p` 的入参）。顺序有意义：后面的 allow 只放开前面拒掉的那一个 helper。 */
export function desktopSandboxProfile(input: DesktopSandboxProfileInput): string {
  const lines = ["(version 1)", "(allow default)"];
  const bundles = unique(input.appBundles);
  if (bundles.length > 0)
    lines.push(
      `(deny file-read* file-write* process-exec ${bundles.map((path) => `(subpath ${sbplString(path)})`).join(" ")})`,
    );
  const data = unique(input.userDataDirs);
  if (data.length > 0)
    lines.push(
      `(deny file-read* file-write* ${data.map((path) => `(subpath ${sbplString(path)})`).join(" ")})`,
    );
  const ids = unique(input.extensionIds).filter((id) => EXTENSION_ID.test(id));
  if (ids.length > 0 && input.chromeDataRoot !== "") {
    const root = regexLiteral(trimSlash(input.chromeDataRoot));
    lines.push(
      `(deny file-read* file-write* ${ids.map((id) => `(regex ${sbplString(`^${root}/.*${id}`)})`).join(" ")})`,
    );
  }
  const manifests = unique(input.nativeMessagingManifests);
  if (manifests.length > 0)
    lines.push(
      `(deny file-write* ${manifests.map((path) => `(literal ${sbplString(path)})`).join(" ")})`,
    );
  const sockets = unique([...input.socketDirs, ...input.userDataDirs]);
  if (sockets.length > 0)
    lines.push(
      `(deny network-outbound ${sockets.map((path) => `(remote unix-socket (subpath ${sbplString(path)}))`).join(" ")})`,
    );
  const targets = unique(input.appleEventTargets);
  if (targets.length > 0)
    lines.push(
      `(deny appleevent-send ${targets.map((id) => `(appleevent-destination ${sbplString(id)})`).join(" ")})`,
    );
  const ancestors = unique(
    [
      ...bundles,
      ...data,
      ...input.socketDirs,
      ...manifests,
      ...(input.chromeDataRoot === "" ? [] : [input.chromeDataRoot]),
    ].flatMap(ancestorsOf),
  );
  if (ancestors.length > 0)
    lines.push(
      `(deny file-write-unlink ${ancestors.map((path) => `(literal ${sbplString(path)})`).join(" ")})`,
    );
  const executables = unique(input.allowedExecutables);
  if (executables.length > 0)
    lines.push(
      `(allow file-read* process-exec ${executables.map((path) => `(literal ${sbplString(path)})`).join(" ")})`,
    );
  return lines.join("\n");
}

/**
 * 进程内预判（§5.2）：一个 realpath 是否落在 H2 黑名单里（Sigla.app / userData / socket 目录 / 扩展数据）。
 * 比较不分大小写——APFS 缺省不区分大小写，`/users/…/sigla` 与 `/Users/…/Sigla` 是同一个目录；区分大小写的卷上只会多拦，不会漏拦。
 */
export function desktopProtectedPathMatch(
  realPath: string,
  input: Pick<
    DesktopSandboxProfileInput,
    "appBundles" | "userDataDirs" | "socketDirs" | "chromeDataRoot" | "extensionIds"
  >,
): boolean {
  const path = trimSlash(realPath).toLowerCase();
  const under = (root: string) => {
    const base = trimSlash(root).toLowerCase();
    return base !== "" && (path === base || path.startsWith(base === "/" ? "/" : `${base}/`));
  };
  if ([...input.appBundles, ...input.userDataDirs, ...input.socketDirs].some(under)) return true;
  if (input.chromeDataRoot === "" || !under(input.chromeDataRoot)) return false;
  return input.extensionIds.some((id) => EXTENSION_ID.test(id) && path.includes(id));
}
