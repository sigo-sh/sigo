import { act, exAgent, sleep, state } from "./common.mjs";

const t0 = Date.now();
for (const wait of [30, 30, 60, 120, 180]) {
  await sleep(wait * 1000);
  const ok = await act(`repay null after +${Math.round((Date.now() - t0) / 1000)}s`, exAgent, {
    operation: "repay",
    token: 0,
    amount: null,
  });
  if (ok) {
    await sleep(1500);
    console.log(JSON.stringify(await state()));
    break;
  }
}
