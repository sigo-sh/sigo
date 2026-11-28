import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { OnboardingState } from "@sigo/environment/contract";

// 首次启动引导（DeskCoreMissing 画板）：只在第一次打开工作台时出现，完成后不再出现，之后改 core 去设置页。
// 完成标记属于这台电脑的环境（ADR-0014）：存在状态目录的 onboarding.json，桌面窗口与本机浏览器共用。

export class Onboarding {
  readonly #file: string;

  constructor(stateDirectory: string) {
    this.#file = join(stateDirectory, "onboarding.json");
  }

  state(): OnboardingState {
    return { pending: !existsSync(this.#file) };
  }

  /** 用户点了「暂不登录」或登录后进入工作台：写下完成时间，之后的打开直接进工作台。 */
  complete(): OnboardingState {
    if (!existsSync(this.#file))
      writeFileSync(this.#file, JSON.stringify({ completedAt: Date.now() }), { mode: 0o600 });
    return this.state();
  }
}
