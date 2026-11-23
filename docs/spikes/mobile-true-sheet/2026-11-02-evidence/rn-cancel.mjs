import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const request = (path) => fetch(`http://localhost:8094/${path}`).then((r) => r.json());
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const android = !!process.env.PROBE_ANDROID;
const target = android ? [540, 727] : [195, 275];
const click = (...args) => {
  if (!android) return execFileSync(".scratch/true-sheet-2026-11-02/click", args.map(String));
  if (args[0] === "windows") return;
  const cmd =
    args[0] === "drag-only"
      ? "input swipe 540 1664 540 1744 400"
      : `input swipe ${args[0]} ${args[1]} ${args[0]} ${args[1]} 80`;
  return execFileSync("/Users/ziyi/Library/Android/sdk/platform-tools/adb", [
    "-s",
    "emulator-5560",
    "shell",
    cmd,
  ]);
};
await request("count-mode");
await request("reset");
await request("present");
await delay(1000);
click("windows", "iPhone 17e");
click("drag-only", 195, 567, 195, 602, 400, 0, 195, 275);
await delay(1100);
const cancellation = await request("events");
if (cancellation.some((e) => e.event === "willDismiss" || e.event === "didDismiss"))
  throw Error("Cancelled pull emitted dismiss lifecycle");
click(...target);
await delay(900);
const afterDimTap = await request("events");
const pass =
  !afterDimTap.some((e) => e.event === "targetPress") &&
  afterDimTap.some((e) => e.event === "didDismiss");
writeFileSync(
  `.scratch/true-sheet-2026-11-02/cancel-${process.env.PROBE_CONTEXT}.json`,
  JSON.stringify({ context: process.env.PROBE_CONTEXT, pass, cancellation, afterDimTap }, null, 2),
);
console.log(JSON.stringify({ pass, cancellation, afterDimTap }));
if (!pass) process.exitCode = 1;
