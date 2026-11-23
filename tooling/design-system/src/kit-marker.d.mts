export const MARKER_PREFIX: string;
export const KIT_MARKER: RegExp;
export const HANDWRITTEN_KIT_BOARDS: ReadonlySet<string>;
export function sha256(text: string): string;
export function isGeneratedKitBoard(file: string): boolean;
