import { loadTerminalHost } from "../src/native.ts";
import { readPin } from "./toolchain.ts";

const path = process.argv[2];
if (!path) throw new Error("缺少待校验的终端 Host 产物路径");
const pin = readPin();
const host = loadTerminalHost({ env: { SIGO_TERMINAL_HOST_NATIVE: path } });
if (host.kind !== "loaded") {
  console.error(host.reason);
  process.exitCode = 1;
} else if (
  host.info.ghostty.commit !== pin.commit ||
  host.info.searchExtensionSha256 !== pin.searchExtensionSha256
) {
  console.error(`Host 的 Ghostty 提交或搜索扩展身份与锁定值不符：${path}`);
  process.exitCode = 1;
}
