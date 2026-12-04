// Build-time variables (read from the environment during `vite build` and embedded into output). All optional: the same build can still connect to any Service via `?service=`.
interface ImportMetaEnv {
  /** Origin of the official Service; when set, the sign-in page shows "Server · Official" and offers "Switch back to official". */
  readonly VITE_SIGO_OFFICIAL_SERVICE?: string;
  /** Set by the `pnpm dev` dev server (SIGO-161): instance name (worktree name), branch, and local environment id; read in dev mode only. */
  readonly VITE_SIGO_DEV_INSTANCE?: string;
  readonly VITE_SIGO_DEV_BRANCH?: string;
  readonly VITE_SIGO_DEV_LOCAL_ENVIRONMENT?: string;
  /** Set to "1" by `pnpm build:test`: exposes acceptance test hooks (such as `window.sigoTerminalScreen.screenText`) only in test builds; unset in production builds. */
  readonly VITE_SIGO_TEST_HOOKS?: string;
}
