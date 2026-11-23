export interface ValidationIssue {
  code:
    | "invalid-catalog"
    | "duplicate-capability"
    | "unknown-dependency"
    | "dependency-cycle"
    | "invalid-evidence-kind"
    | "invalid-requirement"
    | "duplicate-scenario"
    | "invalid-snapshot"
    | "unknown-capability-reference"
    | "unknown-scenario-reference"
    | "evidence-not-applicable"
    | "orphaned-evidence-reference"
    | "orphaned-requirement-reference";
  message: string;
}
