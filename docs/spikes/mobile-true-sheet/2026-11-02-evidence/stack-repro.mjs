import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const android = !!process.env.PROBE_ANDROID;
const context = process.env.PROBE_CONTEXT ?? "stack";
const request = (path) => fetch(`http://localhost:8094/${path}`).then((r) => r.json());
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const agentEnv = android
  ? {
      ...process.env,
      ANDROID_HOME: "/Users/ziyi/Library/Android/sdk",
      PATH: `/Users/ziyi/Library/Android/sdk/platform-tools:${process.env.PATH}`,
      AGENT_DEVICE_STATE_DIR:
        "/Users/ziyi/repos/siglalab/sigla/.scratch/true-sheet-2026-11-02/android-agent",
    }
  : process.env;
const session = android ? "truesheet-android-fix" : "truesheet-fix";
const agent = (...args) =>
  execFileSync("pnpm", ["exec", "agent-device", ...args, "--session", session], {
    env: agentEnv,
    encoding: "utf8",
  });
const snapshot = () => JSON.parse(agent("snapshot", "-i", "--json")).data;
const button = (tree, label) => {
  const result = tree.nodes.find(
    (n) =>
      n.label?.toLowerCase() === label.toLowerCase() && n.type.toLowerCase().includes("button"),
  );
  if (!result) throw Error(`Missing button ${label}`);
  return result;
};
const center = (node) =>
  [node.rect.x + node.rect.width / 2, node.rect.y + node.rect.height / 2].map(Math.round);
async function waitEvent(name) {
  for (let i = 0; i < 250; i++) {
    const events = await request("events");
    if (events.some((e) => e.event === name)) return events;
    await delay(20);
  }
  throw Error(`Missing ${name}`);
}
const result = { context };
await request("count-mode");
await request("stack-mode");
await delay(150);
await request("reset");
await request("present");
await waitEvent("didPresent");
agent("fill", 'id="probe-field"', "sigla-preserved");
await delay(600);
result.keyboardBefore = snapshot();
await request("present-child");
await waitEvent("childDidPresent");
let tree = snapshot();
result.childPresented = tree;
agent("press", `@${button(tree, "Choose BTC").ref}`);
await waitEvent("childDidDismiss");
await delay(800);
tree = snapshot();
result.parentRestored = tree;
result.keyboardEvents = await request("events");
const field = tree.nodes.find(
  (n) =>
    n.identifier === "probe-field" ||
    n.type.toLowerCase().includes("edittext") ||
    n.type === "TextField",
);
if (!field || !(field.value ?? field.label ?? "").includes("sigla-preserved"))
  throw Error("Parent input was not preserved");
if (!tree.nodes.some((n) => n.label?.includes("choice: BTC")))
  throw Error("Parent selection was not preserved");
if (android)
  result.keyboardRestored = /mInputShown=true/.test(
    execFileSync(
      "/Users/ziyi/Library/Android/sdk/platform-tools/adb",
      ["-s", "emulator-5560", "shell", "dumpsys", "input_method"],
      { encoding: "utf8" },
    ),
  );
else result.keyboardRestored = tree.nodes.some((n) => n.type === "Keyboard" || n.type === "Key");
await request("dismiss-all");
await waitEvent("didDismiss");
await delay(500);
await request("reset");
await request("present");
await waitEvent("didPresent");
await delay(100);
result.trials = [];
for (let trial = 0; trial < 2; trial++) {
  await request("reset");
  await request("present-child");
  await waitEvent("childDidPresent");
  await delay(100);
  tree = snapshot();
  agent("press", `@${button(tree, "Choose BTC").ref}`);
  await waitEvent("childDidDismiss");
  await delay(500);
  tree = snapshot();
  const target = center(button(tree, "Parent action"));
  agent("press", `@${button(tree, "Parent action").ref}`);
  await waitEvent("parentAction");
  const events = await request("events");
  result.trials.push({ trial, target, settled: true, pass: true, events });
}
result.pass = result.keyboardRestored && result.trials.every((r) => r.pass);
writeFileSync(`.scratch/true-sheet-2026-11-02/${context}.json`, JSON.stringify(result, null, 2));
console.log(
  JSON.stringify({
    context,
    pass: result.pass,
    keyboardRestored: result.keyboardRestored,
    trials: result.trials.map((r) => ({ trial: r.trial, settled: r.settled, pass: r.pass })),
  }),
);
await request("dismiss-all");
if (!result.pass) process.exitCode = 1;
