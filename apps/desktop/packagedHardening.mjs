// 打包加固（ADR-0265 §3，ADR-0273 §5）：electron-builder 打包时翻的 fuse，与 CI 读产物断言的判据共用这一份。
// 纯函数、零依赖：读产物（@electron/fuses / @electron/asar）的 IO 在 scripts/assert-packaged-hardening.mjs。

/** electron-builder `electronFuses`（FuseOptionsV1）。改这里 = 改 ADR-0265 §3 的表。 */
export const PACKAGED_FUSES = Object.freeze({
  // 防 ELECTRON_RUN_AS_NODE 拿带 Sigla 签名身份的 Node 运行时。
  runAsNode: false,
  // 防 NODE_OPTIONS=--require 把代码注进 main。
  enableNodeOptionsEnvironmentVariable: false,
  // 防 --inspect / SIGUSR1 拿 main 的 inspector。
  enableNodeCliInspectArguments: false,
  // 渲染层走 app://，不需要 file:// 特权。
  grantFileProtocolExtraPrivileges: false,
  // 下两条一起才「无法加载未校验的代码」：改过的 asar 不加载、只从 asar 加载。
  enableEmbeddedAsarIntegrityValidation: true,
  onlyLoadAppFromAsar: true,
  // 渲染层 cookie 落盘加密。
  enableCookieEncryption: true,
});

/** PACKAGED_FUSES 键 → @electron/fuses `FuseV1Options` 在线上的下标。 */
const FUSE_WIRE_INDEX = {
  runAsNode: 0,
  enableCookieEncryption: 1,
  enableNodeOptionsEnvironmentVariable: 2,
  enableNodeCliInspectArguments: 3,
  enableEmbeddedAsarIntegrityValidation: 4,
  onlyLoadAppFromAsar: 5,
  grantFileProtocolExtraPrivileges: 7,
};

/** @electron/fuses `FuseState`：48 = '0'（关）、49 = '1'（开）。 */
const FUSE_STATE = { 48: "off", 49: "on" };

/** 渲染层在 asar 里必须有的文件（入口 + 协议处理器缺了就拒启动的 CSP）。 */
const REQUIRED_ASAR_FILES = ["/renderer/index.html", "/renderer/content-security-policy.txt"];

/**
 * 打包产物的加固违规清单，空数组 = 通过。
 *
 * @param {{
 *   fuseWire: Record<string, unknown>;
 *   resourceEntries: readonly string[];
 *   asarFiles: readonly string[];
 * }} artifact `fuseWire` = `getCurrentFuseWire(<Electron 可执行>)`；`resourceEntries` = Resources 目录的一级条目；
 *   `asarFiles` = app.asar 内文件清单（`/` 开头）。
 * @returns {string[]}
 */
export function packagedHardeningViolations({ fuseWire, resourceEntries, asarFiles }) {
  const violations = [];
  for (const [fuse, enabled] of Object.entries(PACKAGED_FUSES)) {
    const raw = fuseWire[FUSE_WIRE_INDEX[fuse]];
    const actual = raw === undefined ? "missing" : (FUSE_STATE[raw] ?? String(raw));
    const expected = enabled ? "on" : "off";
    if (actual !== expected) violations.push(`fuse ${fuse}: expected ${expected}, got ${actual}`);
  }
  if (resourceEntries.includes("renderer"))
    violations.push("Resources/renderer exists: renderer must live inside app.asar");
  for (const file of REQUIRED_ASAR_FILES) {
    if (!asarFiles.includes(file)) violations.push(`app.asar is missing ${file}`);
  }
  return violations;
}
