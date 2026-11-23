import { installPredictionMock, type PredictionMockOverrides } from "../mocks/predictionMock";
import { test as base, expect } from "./test";

/**
 * prediction 确定性层入口——在基础 `test`（HL mock + DEV_AUTO_AUTH）之上叠加 Polymarket 网络 mock。
 *
 *   import { test, expect } from "../fixtures/prediction";
 *
 * 壳仍需 HL mock（header/nav 装配走 HL），prediction 面另拦 Gamma/CLOB/WS。
 * 场景化 override：`test.use({ predictionMock: { events: [...] } })`。
 */
export const test = base.extend<{
  predictionMock: PredictionMockOverrides;
  _installPredictionMock: void;
}>({
  predictionMock: [{}, { option: true }],

  _installPredictionMock: [
    async ({ page, predictionMock }, use) => {
      const chain = await installPredictionMock(page, predictionMock);
      await use();
      // teardown：链上 mock 遇到未认领的 RPC 方法 → 响亮引爆（它回的是错误、不是编造值）。
      chain.assertNoUnknownMethods();
    },
    { auto: true },
  ],
});

export { expect };
