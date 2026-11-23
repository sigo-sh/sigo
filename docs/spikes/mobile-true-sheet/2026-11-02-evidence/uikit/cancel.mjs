import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const request = (path) => fetch(`http://localhost:8094/${path}`).then((r) => r.json());
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
await request("reset");
await request("present");
await delay(1000);
execFileSync(".scratch/true-sheet-2026-11-02/click", ["windows", "iPhone 17e"]);
execFileSync(".scratch/true-sheet-2026-11-02/click", [
  "drag",
  "195",
  "590",
  "195",
  "625",
  "400",
  "300",
  "195",
  "276",
]);
await delay(900);
const events = await request("events");
writeFileSync(
  ".scratch/true-sheet-2026-11-02/uikit/cancel-results.json",
  JSON.stringify(events, null, 2),
);
console.log(JSON.stringify(events));
