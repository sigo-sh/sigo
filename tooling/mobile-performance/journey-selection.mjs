// 值是 .ad 脚本的基名；真正的文件名按市场展开成 `<基名>.<市场>.ad`（选择器逐市场不同，
// 不再用环境变量拼串——见 SIGLA-633）。
const JOURNEYS = {
  default: "journey",
  "sigla-580": "sigla-580-journey",
};

export function selectJourney(argumentsList) {
  const argument = argumentsList.find((value) => value.startsWith("--scenario="));
  const scenario = argument?.slice("--scenario=".length) ?? "default";
  const journey = JOURNEYS[scenario];
  if (!journey) throw new Error(`未知交互场景: ${scenario}`);
  return { journey, scenario };
}
