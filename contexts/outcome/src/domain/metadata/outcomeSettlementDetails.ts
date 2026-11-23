import type { OutcomeSideMetadata } from "../value-objects/OutcomeSide";
import { parseOutcomePipeMetadata } from "./outcomePipeMetadata";
import { formatOutcomeTimestampUtc } from "./outcomeTimestamp";

export interface OutcomeSettlementRule {
  readonly label: string;
  readonly description: string;
}

export type OutcomeSettlementDetails =
  | {
      readonly kind: "available";
      readonly title: string;
      readonly summary: string;
      readonly rules: ReadonlyArray<OutcomeSettlementRule>;
      readonly sideLabels: ReadonlyArray<string>;
      readonly conclusion: string | undefined;
    }
  | { readonly kind: "unavailable"; readonly title: string };

interface OutcomeSettlementSlotInput {
  readonly name: string;
  readonly quoteToken: string;
  readonly sides: ReadonlyArray<OutcomeSideMetadata> | undefined;
  readonly recurringIndex: number | undefined;
}

interface OutcomeSettlementInput {
  readonly title: string;
  readonly description: string;
  readonly slots: ReadonlyArray<OutcomeSettlementSlotInput>;
}

function sidesByBinaryIdentity(
  slot: OutcomeSettlementSlotInput | undefined,
): ReadonlyArray<OutcomeSideMetadata> {
  return [...(slot?.sides ?? [])].sort((left, right) => left.binarySide - right.binarySide);
}

function unavailable(title: string): OutcomeSettlementDetails {
  return { kind: "unavailable", title };
}

function projectPriceBucket(
  input: OutcomeSettlementInput,
  metadata: Readonly<Record<string, string | undefined>>,
): OutcomeSettlementDetails {
  const underlying = metadata["underlying"];
  const expiry = formatOutcomeTimestampUtc(metadata["expiry"]);
  const [lower, upper] = metadata["priceThresholds"]?.split(",") ?? [];
  const slots = [...input.slots].sort(
    (left, right) =>
      (left.recurringIndex ?? Number.MAX_SAFE_INTEGER) -
      (right.recurringIndex ?? Number.MAX_SAFE_INTEGER),
  );
  const [below, between, above] = slots;
  const primarySides = slots.map((slot) => slot.sides?.find((side) => side.binarySide === 0));
  if (
    underlying === undefined ||
    underlying.trim() === "" ||
    expiry === undefined ||
    lower === undefined ||
    lower.trim() === "" ||
    upper === undefined ||
    upper.trim() === "" ||
    below?.recurringIndex !== 0 ||
    between?.recurringIndex !== 1 ||
    above?.recurringIndex !== 2 ||
    primarySides.some((side) => side === undefined) ||
    slots.some((slot) => slot.quoteToken === "" || slot.quoteToken !== below.quoteToken)
  ) {
    return unavailable(input.title);
  }

  const quoteToken = below.quoteToken;
  const labels = slots.map((slot, index) => `${slot.name}-${primarySides[index]?.label ?? ""}`);
  const [belowLabel, betweenLabel, aboveLabel] = labels;
  if (belowLabel === undefined || betweenLabel === undefined || aboveLabel === undefined) {
    return unavailable(input.title);
  }

  return {
    kind: "available",
    title: input.title,
    summary: `The ${underlying}-${quoteToken} mark price at ${expiry} will be used to determine which outcome settles to $1. At settlement:`,
    rules: [
      {
        label: belowLabel,
        description: `${belowLabel} settles to $1 if the mark price is below ${lower}, and otherwise settles to $0.`,
      },
      {
        label: betweenLabel,
        description: `${betweenLabel} settles to $1 if the mark price is at least ${lower} and less than ${upper}, and otherwise settles to $0.`,
      },
      {
        label: aboveLabel,
        description: `${aboveLabel} settles to $1 if the mark price is at least ${upper}, and otherwise settles to $0.`,
      },
    ],
    sideLabels: sidesByBinaryIdentity(below).map((side) => side.label),
    conclusion: "Exactly one outcome will settle to $1. All other outcomes settle to $0.",
  };
}

function projectPriceBinary(
  input: OutcomeSettlementInput,
  metadata: Readonly<Record<string, string | undefined>>,
): OutcomeSettlementDetails {
  const slot = input.slots[0];
  const underlying = metadata["underlying"];
  const expiry = formatOutcomeTimestampUtc(metadata["expiry"]);
  const targetPrice = metadata["targetPrice"];
  const [primary, dual] = sidesByBinaryIdentity(slot);
  if (
    slot === undefined ||
    input.slots.length !== 1 ||
    underlying === undefined ||
    underlying.trim() === "" ||
    expiry === undefined ||
    targetPrice === undefined ||
    targetPrice.trim() === "" ||
    slot.quoteToken === "" ||
    primary?.binarySide !== 0 ||
    dual?.binarySide !== 1
  ) {
    return unavailable(input.title);
  }

  const market = `${underlying}-${slot.quoteToken}`;
  return {
    kind: "available",
    title: input.title,
    summary: `The ${market} mark price at ${expiry} will determine settlement at target price ${targetPrice}. At settlement:`,
    rules: [
      {
        label: primary.label,
        description: `${primary.label} settles to $1 if the ${market} mark price is at least ${targetPrice}, and otherwise settles to $0.`,
      },
      {
        label: dual.label,
        description: `${dual.label} settles to $1 if the ${market} mark price is below ${targetPrice}, and otherwise settles to $0.`,
      },
    ],
    sideLabels: [primary.label, dual.label],
    conclusion: undefined,
  };
}

function humanDescription(description: string): string | undefined {
  const metadataIndex = description.indexOf(" metadata=");
  const visible = (metadataIndex === -1 ? description : description.slice(0, metadataIndex)).trim();
  if (visible === "" || visible.startsWith("template:") || /^[A-Za-z][A-Za-z0-9]*:/.test(visible)) {
    return undefined;
  }
  return visible;
}

/** `outcomeMeta` 结算事实 → 平台中立详情读模型；事实不足时诚实降级。 */
export function projectOutcomeSettlementDetails(
  input: OutcomeSettlementInput,
): OutcomeSettlementDetails {
  const metadata = parseOutcomePipeMetadata(input.description);
  if (metadata["class"] === "priceBucket") return projectPriceBucket(input, metadata);
  if (metadata["class"] === "priceBinary") return projectPriceBinary(input, metadata);
  if (metadata["class"] !== undefined) return unavailable(input.title);

  const summary = humanDescription(input.description);
  if (summary === undefined) return unavailable(input.title);
  const sideLabels = sidesByBinaryIdentity(input.slots[0]).map((side) => side.label);
  return {
    kind: "available",
    title: input.title,
    summary,
    rules: [],
    sideLabels,
    conclusion: undefined,
  };
}
