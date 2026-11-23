import { IndexTemplate } from "@/layout/templates/IndexTemplate";

/** 三个只读全页共用的壳：Index 模板（PageHeader 标题 + 表主体），内容由各路由面装配。 */
export function StakingFullPage({
  title,
  children,
}: {
  readonly title: React.ReactNode;
  readonly children: React.ReactNode;
}): React.ReactElement {
  return <IndexTemplate title={title}>{children}</IndexTemplate>;
}
