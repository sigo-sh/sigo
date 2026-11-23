declare module "react-copy-to-clipboard" {
  import type { ComponentType, ReactNode } from "react";

  export interface CopyToClipboardProps {
    text: string;
    onCopy?: (text: string, result: boolean) => void;
    options?: {
      debug?: boolean;
      message?: string;
      format?: string;
    };
    children?: ReactNode;
  }

  export const CopyToClipboard: ComponentType<CopyToClipboardProps>;
  export default CopyToClipboard;
}
