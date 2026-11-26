import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// 首次启动引导（DeskCoreMissing 画板）：只在第一次打开工作台时出现，完成后不再出现，之后改 core 去设置页「通用」。
// 完成与否是桌面自己的界面状态，存在 userData/onboarding.json；Companion 不读。

export interface OnboardingState {
  /** 还没走完首次启动引导。 */
  pending: boolean;
}

export class Onboarding {
  readonly #file: string;

  constructor(userData: string) {
    this.#file = join(userData, "onboarding.json");
  }

  state(): OnboardingState {
    return { pending: !existsSync(this.#file) };
  }

  /** 用户点了「暂不登录」或登录后进入工作台：写下完成时间，之后的启动直接进工作台。 */
  complete(): OnboardingState {
    if (!existsSync(this.#file))
      writeFileSync(this.#file, JSON.stringify({ completedAt: Date.now() }), { mode: 0o600 });
    return this.state();
  }
}
