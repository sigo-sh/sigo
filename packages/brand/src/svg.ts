/**
 * Twin Candles 的 SVG 字符串出口（给生成脚本与静态资产用；React 端直接消费 `markLayers`）。
 */
import {
  BIG,
  MARK_BOX,
  MARK_VIEWBOX,
  SMALL,
  tileTransform,
  type Candle,
  type Tier,
} from "./geometry";
import { markLayers, type Layer } from "./layers";
import { WORDMARK } from "./wordmark";

/** 品牌只用黑白（ADR-0342）。 */
export const INK = "#0b0b0c";
export const PAPER = "#f3f3ef";

export type Tone = "dark" | "light";

const TONES: Record<Tone, { fg: string; bg: string }> = {
  dark: { fg: PAPER, bg: INK },
  light: { fg: INK, bg: PAPER },
};

function attrString(attrs: Layer["attrs"], colors: { fg: string; bg: string }): string {
  return Object.entries(attrs)
    .map(([key, value]) => {
      const v = value === "fg" ? colors.fg : value === "bg" ? colors.bg : value;
      return `${key}="${typeof v === "number" ? round(v) : v}"`;
    })
    .join(" ");
}

function round(n: number): string {
  return String(Math.round(n * 1000) / 1000);
}

/** 把图层画成 SVG 片段；`colors` 决定 fg / bg 各涂什么。 */
export function renderLayers(layers: readonly Layer[], colors: { fg: string; bg: string }): string {
  return layers
    .map(
      (l) =>
        `<${l.tag} ${attrString(l.attrs, colors)} fill="${l.paint === "fg" ? colors.fg : colors.bg}"/>`,
    )
    .join("");
}

export interface TileOptions {
  readonly tier?: Tier;
  readonly tone?: Tone;
  /** 像素尺寸（写进 width / height）；缺省只给 viewBox */
  readonly size?: number;
  /** 圆角图标格（favicon 用）；false = 方形满底（交给系统裁圆角） */
  readonly rounded?: boolean;
}

/** 平面图标格：底色方块 + 双烛。 */
export function tileSvg({
  tier = "L",
  tone = "dark",
  size,
  rounded = true,
}: TileOptions = {}): string {
  const c = TONES[tone];
  const dim = size ? ` width="${size}" height="${size}"` : "";
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"${dim}>` +
    `<rect width="100" height="100"${rounded ? ' rx="22"' : ""} fill="${c.bg}"/>` +
    `<g transform="${tileTransform(tier)}">${renderLayers(markLayers({ tier, glint: tier === "L" && tone === "dark" }), c)}</g>` +
    `</svg>`
  );
}

export interface MarkOptions {
  readonly tier?: Tier;
  /** 形体颜色；缺省 currentColor，随所在文字色适配深浅 */
  readonly color?: string;
  /** mask id，同一文档里多份标时用不同前缀 */
  readonly id?: string;
  readonly size?: number;
}

/** 透明挖空标：眼睛与分隔缝是真透明，放在任何底上都成立。 */
export function markSvg({
  tier = "M",
  color = "currentColor",
  id = "sigla-mark",
  size,
}: MarkOptions = {}): string {
  const dim = size ? ` width="${size}" height="${size}"` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${MARK_VIEWBOX}"${dim} fill="none">${markBody({ tier, color, id })}</svg>`;
}

function markBody({ tier, color, id }: { tier: Tier; color: string; id: string }): string {
  const { x, y, size: w } = MARK_BOX;
  const h = w;
  return (
    `<mask id="${id}" maskUnits="userSpaceOnUse" x="${x}" y="${y}" width="${w}" height="${h}">` +
    renderLayers(markLayers({ tier, glint: false }), { fg: "#fff", bg: "#000" }) +
    `</mask>` +
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${color}" mask="url(#${id})"/>`
  );
}

/** 锁版：挖空标 + 「Sigla」字标（Sigla Sans Bold 描成路径），整体 currentColor。 */
export function lockupSvg({ id = "sigla-lockup" }: { id?: string } = {}): string {
  const height = 26;
  const markSize = height;
  const gap = 7;
  const scale = WORDMARK.capScale;
  const textW = WORDMARK.advance * scale;
  const width = Math.ceil(markSize + gap + textW);
  const { x: vx, y: vy, size: vw } = MARK_BOX;
  const k = markSize / vw;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" fill="none">` +
    `<g transform="scale(${round(k)}) translate(${-vx} ${-vy})">${markBody({ tier: "M", color: "currentColor", id })}</g>` +
    `<g transform="translate(${markSize + gap} ${WORDMARK.baseline}) scale(${round(scale)})" fill="currentColor"><path d="${WORDMARK.d}"/></g>` +
    `</svg>`
  );
}

// ---------------------------------------------------------------------------
// 3D（App 图标）：光照体积 + 平滑内阴影 + 左上反光；强度 70%（大佬定）
// ---------------------------------------------------------------------------

export const SOLID_STRENGTH = 0.7;

function puff(id: string, k: number, blur: number): string {
  const scale = 6 * k,
    sc = 1.4 * k,
    shade = 0.35 * k;
  const elev = 55 + (1 - k) * 25,
    selev = 40 + (1 - k) * 15;
  const hl = Math.min(0.8, sc * 0.6);
  return (
    `<filter id="${id}" x="-20%" y="-20%" width="140%" height="140%" color-interpolation-filters="sRGB">` +
    `<feGaussianBlur in="SourceAlpha" stdDeviation="${blur}" result="b"/>` +
    `<feDiffuseLighting in="b" surfaceScale="${round(scale)}" diffuseConstant="1.2" lighting-color="#fff" result="d"><feDistantLight azimuth="225" elevation="${round(elev)}"/></feDiffuseLighting>` +
    `<feGaussianBlur in="d" stdDeviation="1.4" result="ds"/>` +
    `<feSpecularLighting in="b" surfaceScale="${round(scale)}" specularConstant="${round(sc)}" specularExponent="40" lighting-color="#fff" result="s"><feDistantLight azimuth="225" elevation="${round(selev)}"/></feSpecularLighting>` +
    `<feGaussianBlur in="s" stdDeviation="1.1" result="ss"/>` +
    `<feComposite in="ds" in2="SourceAlpha" operator="in" result="d2"/>` +
    `<feComposite in="ss" in2="SourceAlpha" operator="in" result="s2"/>` +
    `<feBlend in="SourceGraphic" in2="d2" mode="multiply" result="m"/>` +
    `<feOffset in="b" dx="${round(-blur * 0.75)}" dy="${round(-blur * 0.95)}" result="o1"/>` +
    `<feComposite in="SourceAlpha" in2="o1" operator="out" result="r1"/>` +
    `<feGaussianBlur in="r1" stdDeviation="${round(blur * 0.55)}" result="r1b"/>` +
    `<feFlood flood-color="#000" flood-opacity="${round(shade)}"/>` +
    `<feComposite in2="r1b" operator="in" result="dark"/>` +
    `<feOffset in="b" dx="${round(blur * 0.55)}" dy="${round(blur * 0.7)}" result="o2"/>` +
    `<feComposite in="SourceAlpha" in2="o2" operator="out" result="r2"/>` +
    `<feGaussianBlur in="r2" stdDeviation="${round(blur * 0.4)}" result="r2b"/>` +
    `<feFlood flood-color="#fff" flood-opacity="${round(hl)}"/>` +
    `<feComposite in2="r2b" operator="in" result="lite"/>` +
    `<feMerge result="mg"><feMergeNode in="m"/><feMergeNode in="dark"/><feMergeNode in="lite"/></feMerge>` +
    `<feComposite in="s2" in2="mg" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="all"/>` +
    `<feComposite in="all" in2="SourceAlpha" operator="in"/>` +
    `</filter>`
  );
}

function solidCandle(o: Candle, fill: string): string {
  const cx = o.x + o.w / 2 - o.ww / 2;
  return (
    `<rect x="${round(cx)}" y="${round(o.y - o.top)}" width="${o.ww}" height="${round(o.top + o.h / 2)}" rx="${o.ww / 2}" fill="${fill}"/>` +
    `<rect x="${round(cx)}" y="${round(o.y + o.h / 2)}" width="${o.ww}" height="${round(o.h / 2 + o.bot)}" rx="${o.ww / 2}" fill="${fill}"/>` +
    `<rect x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" rx="${o.r}" fill="${fill}"/>`
  );
}

const EYE = "#0e0e0f";

export interface SolidOptions {
  /** `tile` = 带深色渐变底；`none` = 透明底（Android 自适应前景、合成用） */
  readonly background?: "tile" | "none";
  /** 圆角裁切（预览 / favicon 式）；App 图标交给系统裁，传 false */
  readonly rounded?: boolean;
  readonly size?: number;
  /** id 前缀，同一文档多份时区分 */
  readonly id?: string;
  readonly strength?: number;
}

/** 3D 图标（光泽搪胶，70% 强度）。 */
export function solidSvg({
  background = "tile",
  rounded = false,
  size,
  id = "s3d",
  strength = SOLID_STRENGTH,
}: SolidOptions = {}): string {
  const k = strength;
  const dim = size ? ` width="${size}" height="${size}"` : "";
  const ids = {
    fb: `${id}-fb`,
    fs: `${id}-fs`,
    ao: `${id}-ao`,
    gr: `${id}-gr`,
    bg: `${id}-bg`,
    clip: `${id}-clip`,
  };
  const big = BIG,
    small = SMALL;
  const defs =
    puff(ids.fb, k, 5) +
    puff(ids.fs, k, 4) +
    `<filter id="${ids.ao}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="2.6"/></filter>` +
    `<filter id="${ids.gr}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="1.6"/></filter>` +
    `<radialGradient id="${ids.bg}" cx="50%" cy="30%" r="85%"><stop offset="0" stop-color="#34343a"/><stop offset="1" stop-color="#070708"/></radialGradient>` +
    (rounded
      ? `<clipPath id="${ids.clip}"><rect width="100" height="100" rx="22"/></clipPath>`
      : "");
  const sleepy = [30, 42]
    .map((cx) => `<path d="M${cx - 4.6},46 A4.6,4 0 0 0 ${cx + 4.6},46 Z" fill="${EYE}"/>`)
    .join("");
  const awake = [64, 72]
    .map(
      (cx) =>
        `<ellipse cx="${cx}" cy="60" rx="3" ry="4.8" fill="${EYE}" transform="rotate(8 ${cx} 60)"/>`,
    )
    .join("");
  const glint = [63.2, 71.2]
    .map((cx) => `<circle cx="${cx}" cy="58" r="0.8" fill="#fff" opacity=".95"/>`)
    .join("");
  const gloss = round(0.55 * k);
  const body =
    `<g transform="${tileTransform("L")}">` +
    `<ellipse cx="50" cy="97" rx="34" ry="3" fill="#000" opacity="${round(0.5 * k)}" filter="url(#${ids.gr})"/>` +
    `<g filter="url(#${ids.fb})">${solidCandle(big, PAPER_SOLID)}</g>` +
    `<ellipse cx="${big.x + 9}" cy="${big.y + 8}" rx="6" ry="3.2" fill="#fff" opacity="${gloss}" transform="rotate(-35 ${big.x + 9} ${big.y + 8})" filter="url(#${ids.gr})"/>` +
    sleepy +
    `<g transform="translate(-3 3)" opacity="${round(0.55 * k)}" filter="url(#${ids.ao})">${solidCandle(small, "#000")}</g>` +
    `<g filter="url(#${ids.fs})">${solidCandle(small, PAPER_SOLID)}</g>` +
    `<ellipse cx="${small.x + 6}" cy="${small.y + 5.5}" rx="3.6" ry="2" fill="#fff" opacity="${gloss}" transform="rotate(-35 ${small.x + 6} ${small.y + 5.5})" filter="url(#${ids.gr})"/>` +
    awake +
    glint +
    `</g>`;
  const bg = background === "tile" ? `<rect width="100" height="100" fill="url(#${ids.bg})"/>` : "";
  const content = rounded ? `<g clip-path="url(#${ids.clip})">${bg}${body}</g>` : bg + body;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"${dim}><defs>${defs}</defs>${content}</svg>`;
}

/** 3D 用的白（滤镜会压暗，所以底色取纯白）。 */
const PAPER_SOLID = "#f3f3ef";

/**
 * macOS 图标：1024 画布里 824 的圆角方块（Apple 图标网格），带投影；内容是 3D 图标格。
 */
export function macIconSvg({ size = 1024 }: { size?: number } = {}): string {
  const inner = solidSvg({ background: "tile", rounded: true, id: "mac" })
    .replace(/^<svg[^>]*>/, "")
    .replace(/<\/svg>$/, "");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="${size}" height="${size}">` +
    `<defs><filter id="mac-shadow" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="10" stdDeviation="14" flood-color="#000" flood-opacity=".35"/></filter></defs>` +
    `<g filter="url(#mac-shadow)"><svg x="100" y="100" width="824" height="824" viewBox="0 0 100 100">${inner}</svg></g>` +
    `</svg>`
  );
}
