import { SpaceTile, spaceTileTone } from "../ui/index.ts";

/** 首字母方块：字母和四色都按终端/Space 名取，同名同色（与 Inbox、桌面同一算法）。 */
export function TerminalTile({ label }: { label: string }) {
  const first = label.codePointAt(0);
  const letter = first === undefined ? "" : String.fromCodePoint(first).toUpperCase();
  return <SpaceTile letter={letter} tone={spaceTileTone(label)} />;
}
