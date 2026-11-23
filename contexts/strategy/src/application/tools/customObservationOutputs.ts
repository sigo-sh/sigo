import type {
  CustomObservationDetail,
  CustomObservationListItem,
  CustomObservationUse,
  PinnedCustomObservation,
  StructuredStrategyDefinition,
} from "../../server";

// 观察点库（SIG-202）的结果 → 给模型的输出：只挑字段、换名字（scriptId → strategyId、id → observationId）、ms → ISO。

const iso = (time: number): string => new Date(time).toISOString();

function useView(use: CustomObservationUse) {
  return {
    strategyId: use.scriptId,
    strategyName: use.scriptName,
    versionId: use.versionId,
    versionNumber: use.versionNumber,
    revision: use.revision,
    behind: use.behind,
    latestVersion: use.latestVersion,
    deployments: use.deployments,
  };
}

function summaryView(observation: CustomObservationListItem) {
  return {
    observationId: observation.id,
    revision: observation.revision,
    name: observation.name,
    description: observation.description,
    output: observation.output,
    inputs: observation.inputs,
    reads: observation.reads,
    updatedAt: iso(observation.updatedAt),
    usedBy: observation.usedBy.map(useView),
  };
}

export function customObservationListOutput(items: readonly CustomObservationListItem[]) {
  return { observations: items.map(summaryView) };
}

/** `get_custom_observation` 带代码；`save_custom_observation` 不回代码（模型刚写的）。 */
export function customObservationOutput(
  observation: CustomObservationDetail,
  { withCode }: { readonly withCode: boolean },
) {
  const { code, ...summary } = observation;
  return {
    observation: {
      ...summaryView(summary),
      latestRevision: observation.latestRevision,
      ...(withCode ? { code } : {}),
    },
  };
}

/**
 * `get_strategy` 里的结构化定义：钉住的观察点副本不带代码（要看代码用 `get_custom_observation`），并排在规则之后——输出
 * 超长被截断时，先丢的是副本说明而不是规则。
 */
type DefinitionOutput = Omit<StructuredStrategyDefinition, "customObservations"> & {
  readonly customObservations?: readonly Omit<PinnedCustomObservation, "code">[];
};

export function structuredDefinitionOutput(
  definition: StructuredStrategyDefinition,
): DefinitionOutput {
  const { customObservations, ...authored } = definition;
  if (customObservations === undefined) return authored;
  return {
    ...authored,
    customObservations: customObservations.map(
      ({ libraryId, revision, name, description, output, inputs }) => ({
        libraryId,
        revision,
        name,
        description,
        output,
        inputs,
      }),
    ),
  };
}
