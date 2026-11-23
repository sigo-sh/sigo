import { join } from "node:path";

export interface MobileTracerPaths {
  output: string;
  junit: string;
  maestroArtifacts: string;
  allureResults: string;
  allureReport: string;
  history: string;
  flow: string;
}

export function createMobileTracerPaths(repoRoot: string): MobileTracerPaths {
  const output = join(repoRoot, ".test-evidence", "mobile");
  return {
    output,
    junit: join(output, "maestro-junit.xml"),
    maestroArtifacts: join(output, "maestro-artifacts"),
    allureResults: join(output, "allure-results"),
    allureReport: join(output, "allure-report"),
    history: join(repoRoot, ".test-evidence", "history", "allure-mobile.jsonl"),
    flow: join(repoRoot, "apps", "mobile", ".maestro", "markets-nav.devclient.yaml"),
  };
}
