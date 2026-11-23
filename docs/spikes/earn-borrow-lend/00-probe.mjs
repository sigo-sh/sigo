import { agent, master, post, spot, state } from "./common.mjs";

console.log("master", master.address, "agent", agent.address);
console.log(
  "extraAgents",
  JSON.stringify(await post({ type: "extraAgents", user: master.address })),
);
console.log("state", JSON.stringify(await state()));
console.log("spot", JSON.stringify(await spot()));
