export interface VaultCreationIntent {
  readonly name: string;
  readonly description: string;
  readonly initialDeposit: string;
}

export type VaultCreationTextField = "name" | "description";
export interface VaultCreationTextAssessment {
  readonly value: string;
  readonly length: number;
  readonly minimum: number;
  readonly maximum: number;
  readonly issue: "too-short" | "too-long" | null;
}

const TEXT_LIMITS = {
  name: { minimum: 3, maximum: 50 },
  description: { minimum: 10, maximum: 250 },
} as const;

/** 校验与提交共用 trim 值，字符数沿公开 SDK 的 UTF-16 length。 */
export function assessVaultCreationText(
  input: string,
  field: VaultCreationTextField,
): VaultCreationTextAssessment {
  const value = input.trim();
  const { minimum, maximum } = TEXT_LIMITS[field];
  return {
    value,
    length: value.length,
    minimum,
    maximum,
    issue: value.length < minimum ? "too-short" : value.length > maximum ? "too-long" : null,
  };
}
