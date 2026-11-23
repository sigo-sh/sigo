// 真实 CGEvent 输入；先做坐标校准，再断言关闭转场期间背后按钮是否响应。
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const [dismissX, dismissY, targetX, targetY, ...samples] = process.argv.slice(2).map(Number);
if (![dismissX, dismissY, targetX, targetY].every(Number.isFinite))
  throw Error("Usage: node repro.mjs dismissX dismissY targetX targetY [gapMs ...]");
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const request = (path) =>
  fetch(`http://localhost:8094/${path}`).then((response) => response.json());
const click = (...coords) => {
  if (process.env.PROBE_ANDROID) {
    const cmd =
      coords.length === 2
        ? `input swipe ${coords[0]} ${coords[1]} ${coords[0]} ${coords[1]} 80`
        : `input swipe ${coords[0]} ${coords[1]} ${coords[0]} ${coords[1]} 80; sleep ${coords[2] / 1000}; input swipe ${coords[3]} ${coords[4]} ${coords[3]} ${coords[4]} 80`;
    return execFileSync(
      "/Users/ziyi/Library/Android/sdk/platform-tools/adb",
      ["-s", "emulator-5560", "shell", cmd],
      { encoding: "utf8" },
    ).trim();
  }
  return execFileSync(fileURLToPath(new URL("./click", import.meta.url)), coords.map(String), {
    encoding: "utf8",
  }).trim();
};
async function waitEvent(name) {
  const start = Date.now();
  while (Date.now() - start < 5000) {
    const events = await request("events");
    if (events.some((event) => event.event === name)) return events;
    await delay(20);
  }
  throw Error(`Timed out waiting for ${name}`);
}
if (process.env.PROBE_SIM_TITLE) {
  execFileSync(fileURLToPath(new URL("./click", import.meta.url)), [
    "windows",
    process.env.PROBE_SIM_TITLE,
  ]);
  await delay(300);
}
await request("count-mode");
await request("reset");
click(targetX, targetY);
const calibration = await waitEvent("targetPress");
const secondX = Number(process.env.PROBE_SECOND_X ?? targetX);
const secondY = Number(process.env.PROBE_SECOND_Y ?? targetY);
const results = [];
for (const gap of samples.length ? samples : [50, 100, 150, 300, 500, 700]) {
  await request("reset");
  await request(process.env.PROBE_NEXT ? "next-mode" : "count-mode");
  const connection = await request("present");
  if (connection.clients !== 1)
    throw Error(`Expected one probe connection, got ${connection.clients}`);
  await waitEvent("didPresent");
  await delay(100);
  const driver = process.env.PROBE_BACK
    ? execFileSync(
        "/Users/ziyi/Library/Android/sdk/platform-tools/adb",
        [
          "-s",
          "emulator-5560",
          "shell",
          `input keyevent 4; sleep ${gap / 1000}; input swipe ${targetX} ${targetY} ${targetX} ${targetY} 80`,
        ],
        { encoding: "utf8" },
      ).trim()
    : process.env.PROBE_NEGATIVE
      ? click(targetX, targetY)
      : process.env.PROBE_DRAG && process.env.PROBE_ANDROID
        ? execFileSync(
            "/Users/ziyi/Library/Android/sdk/platform-tools/adb",
            [
              "-s",
              "emulator-5560",
              "shell",
              `input swipe ${dismissX} ${dismissY} ${dismissX} ${dismissY + Number(process.env.PROBE_DRAG_DISTANCE ?? 600)} 100; sleep ${gap / 1000}; input swipe ${targetX} ${targetY} ${targetX} ${targetY} 80`,
            ],
            { encoding: "utf8" },
          ).trim()
        : process.env.PROBE_DRAG
          ? execFileSync(
              fileURLToPath(new URL("./click", import.meta.url)),
              [
                "drag",
                dismissX,
                dismissY,
                dismissX,
                dismissY + 160,
                100,
                gap,
                targetX,
                targetY,
              ].map(String),
              { encoding: "utf8" },
            ).trim()
          : click(dismissX, dismissY, gap, secondX, secondY);
  await waitEvent("didDismiss");
  if (process.env.PROBE_NEXT) {
    await waitEvent("nextDidPresent");
    await request("dismiss-all");
    await waitEvent("nextDidDismiss");
  }
  await delay(300);
  const events = await request("events");
  const dismiss = events.find((event) => event.event === "willDismiss");
  const done = events.find((event) => event.event === "didDismiss");
  const target = events.find((event) => event.event === "targetPress");
  if (!dismiss || !done) throw Error("Invalid trial: sheet did not close");
  const result = { gapMs: gap, pass: !!target, closeMs: done.time - dismiss.time, driver, events };
  results.push(result);
  console.log(JSON.stringify(result));
}
writeFileSync(
  new URL(`./results-${Date.now()}.json`, import.meta.url),
  JSON.stringify(
    {
      context: process.env.PROBE_CONTEXT ?? "full-app-ios27",
      next: !!process.env.PROBE_NEXT,
      drag: !!process.env.PROBE_DRAG,
      negativeControl: !!process.env.PROBE_NEGATIVE,
      calibration,
      results,
    },
    null,
    2,
  ),
);
process.exitCode = results.every((result) => result.pass) ? 0 : 1;
