// 测试用帧构造器：只按 ADR-0017「差分帧 v1」的字段顺序拼字节（独立于 Host 编码器）。

/// 帧构造器：只按 ADR 的字段顺序拼字节。
pub struct Bytes(pub Vec<u8>);

/// 一个区段：样式位、前景色字节、背景色字节、各格（宽度、文字）。
pub type Run<'a> = (u8, &'a [u8], &'a [u8], &'a [(u8, &'a str)]);

impl Bytes {
    pub fn header(kind: u8, cols: u16, rows: u16) -> Self {
        let mut out = vec![1, kind];
        out.extend_from_slice(&cols.to_le_bytes());
        out.extend_from_slice(&rows.to_le_bytes());
        out.extend_from_slice(&[0, 0]);
        Self(out)
    }

    pub fn screen(
        mut self,
        cursor: (u16, u16, u8),
        modes: u32,
        title: Option<&str>,
        lines: u16,
    ) -> Self {
        self.0.push(u8::from(title.is_some()));
        self.0.extend_from_slice(&cursor.0.to_le_bytes());
        self.0.extend_from_slice(&cursor.1.to_le_bytes());
        self.0.push(cursor.2);
        self.0.extend_from_slice(&modes.to_le_bytes());
        if let Some(title) = title {
            self.0
                .extend_from_slice(&(title.len() as u32).to_le_bytes());
            self.0.extend_from_slice(title.as_bytes());
        }
        self.0.extend_from_slice(&lines.to_le_bytes());
        self
    }

    pub fn line(mut self, y: u16, runs: &[Run<'_>]) -> Self {
        self.0.extend_from_slice(&y.to_le_bytes());
        self.0.extend_from_slice(&(runs.len() as u16).to_le_bytes());
        for (attrs, fg, bg, cells) in runs {
            self.0.push(*attrs);
            self.0.extend_from_slice(fg);
            self.0.extend_from_slice(bg);
            self.0
                .extend_from_slice(&(cells.len() as u16).to_le_bytes());
            for (width, text) in *cells {
                self.0.push(*width);
                self.0.push(text.len() as u8);
                self.0.extend_from_slice(text.as_bytes());
            }
        }
        self
    }
}

/// 默认色。
pub const DEFAULT: &[u8] = &[0];
