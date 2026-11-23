export type SentryBuildTarget = "web" | "desktop-renderer" | "desktop-main" | "mobile";

export interface SentryBuildInput {
  readonly target: SentryBuildTarget;
  readonly network: string | undefined;
  readonly dsn: string | undefined;
  readonly authToken: string | undefined;
  readonly org: string | undefined;
  readonly probe?: boolean;
  readonly allowUploadFailure?: boolean;
}

export function mainnetSentryBuildProblems(input: SentryBuildInput): string[];
export function assertMainnetSentryBuild(input: SentryBuildInput): void;
