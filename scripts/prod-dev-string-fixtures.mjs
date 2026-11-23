#!/usr/bin/env node
// production DEV 字符串闸的捕获率红绿环：同一份临时产物先造违规，再恢复干净。
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sigla-prod-dev-strings-"));
const chunk = path.join(tmp, "client", "assets", "fixture.js");

function runProbe() {
  try {
    const stdout = execFileSync("node", ["scripts/prod-dev-string-probe.mjs", `--dist=${tmp}`], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: "pipe",
    });
    return { red: false, text: stdout };
  } catch (error) {
    return { red: true, text: `${error.stdout ?? ""}${error.stderr ?? ""}` };
  }
}

try {
  fs.mkdirSync(path.dirname(chunk), { recursive: true });
  fs.writeFileSync(chunk, 'console.log("dev-local");\n');

  const red = runProbe();
  if (
    !red.red ||
    !red.text.includes("dev-local") ||
    !red.text.includes("client/assets/fixture.js")
  ) {
    throw new Error(`违规夹具未被准确抓住：\n${red.text}`);
  }
  console.log("✓ 产物含 dev-local → 闸红且点名字符串与文件");

  fs.writeFileSync(chunk, 'console.log("production");\n');
  const green = runProbe();
  if (green.red) throw new Error(`恢复干净后仍误报：\n${green.text}`);
  console.log("✓ 恢复干净产物 → 闸绿");

  // 私钥形态（SIGLA-1398 包 K3）：未登记的 0x+64hex 红；allowlist 内常量（secp256k1 p）绿。
  fs.writeFileSync(chunk, `const k="0x${"ab12".repeat(16)}";\n`);
  const keyRed = runProbe();
  if (
    !keyRed.red ||
    !keyRed.text.includes("私钥形态") ||
    keyRed.text.includes("ab12ab12ab12ab12")
  ) {
    throw new Error(`私钥形态夹具未被准确抓住（或日志泄露了整串）：\n${keyRed.text}`);
  }
  console.log("✓ 产物含未登记 0x+64hex → 闸红且日志只打码");

  fs.writeFileSync(
    chunk,
    'const p="0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2f";\n',
  );
  const keyGreen = runProbe();
  if (keyGreen.red) throw new Error(`allowlist 常量被误报：\n${keyGreen.text}`);
  console.log("✓ allowlist 内常量 → 闸绿");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log("\n✅ production DEV 字符串闸捕获率 OK：4/4。");
