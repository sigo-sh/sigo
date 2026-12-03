// kitty 图片图层（SIGO-193）：屏幕模型提供图片像素与放置（`TerminalModel.images`；本地呈现路径暂不提供），这里按视图自己的
// 格子把每处放置摆成一块画布，叠在渲染器画布上方。不进 Worker 渲染器：图片很少变，DOM 画布由浏览器合成，
// 不占终端每帧的绘制预算；代价是 z < 0（文字下方）的放置也画在文字上方（见 SIGO-193 偏差）。
import type { TerminalImage, TerminalImages } from "./model.ts";

interface Geometry {
  readonly cellWidth: number;
  readonly cellHeight: number;
  readonly cols: number;
  readonly rows: number;
  /** 回看的行数：屏幕行在视口里下移这么多。 */
  readonly offset: number;
}

/** 一处放置在本层的画布：按「图片 + 变更后的像素 + 源矩形」复用，只在这些变了时重画像素。 */
interface Piece {
  readonly key: string;
  readonly canvas: HTMLCanvasElement;
}

export class ImageLayer {
  readonly #element: HTMLDivElement;
  #pieces: Piece[] = [];
  #version = -1;
  #readyVersion: number | undefined;
  #imageSet = "";
  get imageSet(): string {
    return this.#imageSet;
  }
  get readyVersion(): number | undefined {
    return this.#readyVersion;
  }
  #geometry: Geometry | undefined;

  readonly #allowPixels: ((pixels: number) => boolean) | undefined;

  constructor(parent: HTMLElement, allowPixels?: (pixels: number) => boolean) {
    this.#allowPixels = allowPixels;
    this.#element = document.createElement("div");
    this.#element.dataset["terminalImages"] = "";
    Object.assign(this.#element.style, {
      position: "absolute",
      left: "0",
      top: "0",
      overflow: "hidden",
      pointerEvents: "none",
    } satisfies Partial<CSSStyleDeclaration>);
    parent.append(this.#element);
  }

  /** 按镜像当前的放置与视图几何重摆；两者都没变时什么都不做。 */
  sync(images: TerminalImages | undefined, geometry: Geometry): void {
    const version = images?.version ?? -1;
    if (version === this.#version && sameGeometry(geometry, this.#geometry)) return;
    this.#readyVersion = undefined;
    if (images?.complete === false) return;
    const { cellWidth, cellHeight, cols, rows, offset } = geometry;
    Object.assign(this.#element.style, {
      width: `${cols * cellWidth}px`,
      height: `${rows * cellHeight}px`,
    });
    const placements = images?.placements ?? [];
    const scaleX = images?.cellWidth ? cellWidth / images.cellWidth : 0;
    const scaleY = images?.cellHeight ? cellHeight / images.cellHeight : 0;
    const previous = new Map(this.#pieces.map((piece) => [piece.key, piece]));
    const planned = [...placements]
      .sort((a, b) => a.z - b.z)
      .flatMap((placement) => {
        if (!scaleX || !scaleY || !placement.width || !placement.height) return [];
        const { image } = placement;
        const key = `${image.id}:${version}:${placement.sourceX},${placement.sourceY},${placement.sourceWidth},${placement.sourceHeight}`;
        const reused = previous.get(key);
        previous.delete(key);
        const crop = sourceRect(image, placement);
        return [{ placement, key, reused, crop }];
      });
    const newPixels = planned.reduce(
      (sum, { reused, crop }) => sum + (reused ? 0 : crop.sw * crop.sh),
      0,
    );
    if (this.#allowPixels && !this.#allowPixels(newPixels)) return;
    this.#version = version;
    this.#geometry = geometry;
    const next: Piece[] = [];
    for (const { placement, key, reused, crop } of planned) {
      const canvas = reused?.canvas ?? paint(placement.image, crop);
      if (!canvas) {
        this.#version = -1;
        return;
      }
      Object.assign(canvas.style, {
        position: "absolute",
        left: `${placement.col * cellWidth + placement.x * scaleX}px`,
        top: `${(placement.row + offset) * cellHeight + placement.y * scaleY}px`,
        width: `${placement.width * scaleX}px`,
        height: `${placement.height * scaleY}px`,
      } satisfies Partial<CSSStyleDeclaration>);
      next.push({ key, canvas });
    }
    this.#imageSet = planned
      .map(({ placement: p }) => [p.image.id, p.col, p.row, p.sourceX, p.sourceY].join(","))
      .join(";");
    this.#readyVersion = version;
    this.#pieces = next;
    this.#element.replaceChildren(...next.map((piece) => piece.canvas));
  }

  dispose(): void {
    this.#pieces = [];
    this.#element.remove();
  }
}

function sameGeometry(a: Geometry, b: Geometry | undefined) {
  return (
    !!b &&
    a.cellWidth === b.cellWidth &&
    a.cellHeight === b.cellHeight &&
    a.cols === b.cols &&
    a.rows === b.rows &&
    a.offset === b.offset
  );
}

/** 把图片的源矩形（原图像素，按实际收到的像素换算）画进一块恰好大小的画布，CSS 再缩放到目标格子。 */
function sourceRect(
  image: TerminalImage,
  source: {
    readonly sourceX: number;
    readonly sourceY: number;
    readonly sourceWidth: number;
    readonly sourceHeight: number;
  },
) {
  const kx = image.sourceWidth ? image.width / image.sourceWidth : 1;
  const ky = image.sourceHeight ? image.height / image.sourceHeight : 1;
  const sx = Math.min(image.width - 1, Math.floor(source.sourceX * kx));
  const sy = Math.min(image.height - 1, Math.floor(source.sourceY * ky));
  const sw = Math.max(
    1,
    Math.min(image.width - sx, Math.round((source.sourceWidth || image.sourceWidth) * kx)),
  );
  const sh = Math.max(
    1,
    Math.min(image.height - sy, Math.round((source.sourceHeight || image.sourceHeight) * ky)),
  );
  return { sx, sy, sw, sh };
}

function paint(
  image: TerminalImage,
  { sx, sy, sw, sh }: ReturnType<typeof sourceRect>,
): HTMLCanvasElement | undefined {
  const canvas = document.createElement("canvas");
  canvas.width = sw;
  canvas.height = sh;
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  context.putImageData(
    new ImageData(image.rgba, image.width, image.height),
    -sx,
    -sy,
    sx,
    sy,
    sw,
    sh,
  );
  return canvas;
}
