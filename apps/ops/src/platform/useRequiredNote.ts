/** 运营写动作的必填备注状态（review B8：所有弹窗共用一个「空备注不放行」判据，ADR-0283 §7）。 */
import { useState } from "react";

/** 备注值 + 「点确认时为空」标记。`take()` 返回去空白后的备注，空 = 标红并返回 null。 */
export function useRequiredNote() {
  const [note, setNoteValue] = useState("");
  const [missing, setMissing] = useState(false);
  return {
    note,
    missing,
    setNote: (value: string) => {
      setNoteValue(value);
      setMissing(false);
    },
    take: (): string | null => {
      const trimmed = note.trim();
      if (trimmed === "") {
        setMissing(true);
        return null;
      }
      return trimmed;
    },
  };
}

export type RequiredNote = ReturnType<typeof useRequiredNote>;
