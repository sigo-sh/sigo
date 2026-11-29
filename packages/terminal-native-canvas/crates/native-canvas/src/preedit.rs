//! 输入法预编辑串换成渲染器图层的编码（`Overlay::set_preedit`：每字素 `[列, 行, 宽度 | 选中 << 8 | 字数 << 16]`）。
//! 原型按字符排（不拆字素簇），从光标列起放在同一行，越过右边界的字丢掉。

/// 东亚宽字符与 emoji 占两格（粗略区间，够预编辑用）。
fn is_wide(c: char) -> bool {
    matches!(u32::from(c),
        0x1100..=0x115f
        | 0x2e80..=0xa4cf
        | 0xac00..=0xd7a3
        | 0xf900..=0xfaff
        | 0xfe30..=0xfe4f
        | 0xff00..=0xff60
        | 0xffe0..=0xffe6
        | 0x1f300..=0x1faff
        | 0x20000..=0x3fffd)
}

pub fn encode(text: &str, col: u16, row: u16, cols: u16) -> (Vec<u32>, String) {
    let mut words = Vec::new();
    let mut kept = String::new();
    let mut x = u32::from(col);
    for c in text.chars() {
        let width: u32 = if is_wide(c) { 2 } else { 1 };
        if x + width > u32::from(cols) {
            break;
        }
        words.extend([x, u32::from(row), width | 1 << 16]);
        kept.push(c);
        x += width;
    }
    (words, kept)
}

#[cfg(test)]
#[path = "preedit_tests.rs"]
mod tests;
