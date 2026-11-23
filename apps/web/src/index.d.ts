/// <reference types="vitest/globals" />
import "@total-typescript/ts-reset";

declare module "*.svg" {
  const content: {
    id: string;
    viewBox: string;
  };
  export default content;
}

// 放宽组件类型检查

// 全局类型声明
declare global {
  // Window interface is extended in src/types/index.ts
  // Removed [key: string]: any to avoid type conflicts

  // 放宽所有 React 组件的 props 类型检查
  namespace JSX {
    interface IntrinsicAttributes {
      [key: string]: unknown;
    }
  }
}

declare module "*.png" {
  const content: string;
  export default content;
}

declare module "*.jpg" {
  const content: string;
  export default content;
}

declare module "*.jpeg" {
  const content: string;
  export default content;
}

declare module "*.gif" {
  const content: string;
  export default content;
}

declare module "*.webp" {
  const content: string;
  export default content;
}

declare module "*.xhtml?raw" {
  const content: string;
  export default content;
}
