/**
 * resolveSpotTokenLinks —— spot 市场头部「More Info」外链组的归并规则（SIGLA-1268）。
 *
 * 镜像官方前端 `jd(Md[name] ?? annotation)`：Spot Token Links 写死表优先，`tokenAnnotation`
 * 未文档化兜底仅在表未命中时生效；两源都无 → `undefined`（渲染侧据此决定是否出「More Info」格）。
 */
import { spotTokenLinks, type SpotTokenLinks } from "@sigla/shared-kernel";

export function resolveSpotTokenLinks(
  baseDisplayName: string,
  annotationLinks: SpotTokenLinks | undefined,
): SpotTokenLinks | undefined {
  return spotTokenLinks(baseDisplayName) ?? annotationLinks;
}
