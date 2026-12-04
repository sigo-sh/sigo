import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { OnboardingState } from "@sigo/environment/contract";

// Initial startup onboarding (DeskCoreMissing board): shown only on the first workbench open, never again once completed; changing core afterward goes to Settings.
// Completion marker belongs to this computer's Environment (ADR-0014): stored in onboarding.json in the state directory and shared between desktop window and local browser.

export class Onboarding {
  readonly #file: string;

  constructor(stateDirectory: string) {
    this.#file = join(stateDirectory, "onboarding.json");
  }

  state(): OnboardingState {
    return { pending: !existsSync(this.#file) };
  }

  /** User clicked "Skip for now" or entered the workbench after signing in: record completion time so subsequent opens enter the workbench directly. */
  complete(): OnboardingState {
    if (!existsSync(this.#file))
      writeFileSync(this.#file, JSON.stringify({ completedAt: Date.now() }), { mode: 0o600 });
    return this.state();
  }
}
