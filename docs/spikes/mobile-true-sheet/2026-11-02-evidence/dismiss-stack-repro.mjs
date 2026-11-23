import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const request = (path) => fetch(`http://localhost:8094/${path}`).then((r) => r.json());
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitEvent(name) {
  for (let i = 0; i < 300; i++) {
    const events = await request("events");
    if (events.some((e) => e.event === name)) return events;
    await delay(20);
  }
  throw Error(`Missing ${name}`);
}
await request("stack-small-mode");
await request("count-mode");
await delay(300);
execFileSync(".scratch/true-sheet-2026-11-02/click", ["windows", "iPhone 17e"]);
const results = [];
for (const gap of [50, 100, 300, 700]) {
  await request("reset");
  await request("present");
  await waitEvent("didPresent");
  await request("present-child");
  await waitEvent("childDidPresent");
  await delay(100);
  await request("reset");
  await request("dismiss-all");
  await delay(gap);
  execFileSync(".scratch/true-sheet-2026-11-02/click", ["195", "275"]);
  await waitEvent("didDismiss");
  await delay(300);
  const events = await request("events");
  const pass = events.some((e) => e.event === "targetPress");
  results.push({ gap, pass, events });
}
const result = { context: process.env.PROBE_CONTEXT, results };
writeFileSync(
  `.scratch/true-sheet-2026-11-02/${process.env.PROBE_CONTEXT}.json`,
  JSON.stringify(result, null, 2),
);
console.log(JSON.stringify(result));
if (results.some((r) => !r.pass)) process.exitCode = 1;
