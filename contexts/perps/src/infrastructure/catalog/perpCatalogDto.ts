/**
 * perp 分类 / 注解两条读的缓存单元（wire DTO）与记忆化 map 投影（ADR-0169）。
 *
 * 缓存层放 HL 原样的数组形状（JSON 往返安全）；`ReadonlyMap` 只在投影里建，按 DTO 引用记忆化——
 * 同一份 DTO 全局只建一次 map，跨 observer、跨 render 共享。
 *
 * 🔴 改本文件 DTO 形状 = 改 mobile 落盘格式：同步把 `apps/mobile/src/platform/query/queryPersistPolicy.ts`
 * 的 `QUERY_PERSIST_SCHEMA_VERSION` +1，否则旧落盘会以旧形状被恢复。
 */
import type { PerpAnnotation } from "../../domain/entities/AssetCtx";

/** HL `perpCategories` 的 `[coin, category]` 元组表，原样（不清洗 builder 文本）。 */
export type PerpCategoriesDto = ReadonlyArray<readonly [string, string]>;

/** `perpConciseAnnotations` 解码后的注解列表（{@link PerpAnnotation} 本身即纯 JSON）。 */
export type PerpAnnotationsDto = ReadonlyArray<PerpAnnotation>;

const categoryProjections = new WeakMap<PerpCategoriesDto, ReadonlyMap<string, string>>();
const annotationProjections = new WeakMap<
  PerpAnnotationsDto,
  ReadonlyMap<string, PerpAnnotation>
>();

/** coin → builder 自报 category；同一 DTO 引用恒返回同一 map。 */
export function projectPerpCategories(dto: PerpCategoriesDto): ReadonlyMap<string, string> {
  const cached = categoryProjections.get(dto);
  if (cached) return cached;
  const projected = new Map(dto);
  categoryProjections.set(dto, projected);
  return projected;
}

/** coin → 注解；同一 DTO 引用恒返回同一 map。 */
export function projectPerpAnnotations(
  dto: PerpAnnotationsDto,
): ReadonlyMap<string, PerpAnnotation> {
  const cached = annotationProjections.get(dto);
  if (cached) return cached;
  const projected = new Map(dto.map((a) => [a.coin, a]));
  annotationProjections.set(dto, projected);
  return projected;
}
