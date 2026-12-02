import { describe, expect, it } from "vitest";

import { terminalImagePathArgument } from "../src/terminal-image-write.ts";

describe("图片路径按目标机路径格式引用", () => {
  it.each([
    ["/home/图片 文件's/image.png", "'/home/图片 文件'\\''s/image.png'"],
    ["C:\\Users\\图片 文件\\image.png", '"C:\\Users\\图片 文件\\image.png"'],
    ["\\\\box\\share\\图片 文件\\image.png", '"\\\\box\\share\\图片 文件\\image.png"'],
  ])("引用绝对路径 %s", (path, argument) => {
    expect(terminalImagePathArgument(path)).toBe(argument);
  });

  it.each(["", "../relative.png", "C:relative.png", "/bad\npath.png", 'C:\\bad"path.png'])(
    "拒绝无效路径 %s",
    (path) => {
      expect(terminalImagePathArgument(path)).toBeUndefined();
    },
  );
});
