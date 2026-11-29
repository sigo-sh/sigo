//! 差分帧 v1 的字节读取（ADR-0017）。全部小端；长度、枚举值、UTF-8 都按外部输入核对。

use std::fmt;

use crate::grid::{Color, Cursor, CursorShape};

pub const VERSION: u8 = 1;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FrameError(String);

impl FrameError {
    pub fn new(message: impl Into<String>) -> Self {
        Self(message.into())
    }
}

impl fmt::Display for FrameError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "差分帧不合规：{}", self.0)
    }
}

impl std::error::Error for FrameError {}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Snapshot,
    Delta,
    Size,
}

pub struct Header {
    pub kind: Kind,
    pub cols: u16,
    pub rows: u16,
}

pub struct Screen<'a> {
    pub cursor: Cursor,
    pub modes: u32,
    pub title: Option<&'a str>,
    pub lines: u16,
    /// 帧尾带 OSC 8 链接区段（SIGO-193，标志 bit1）：渲染器不用，读完行后跳过。
    pub links: bool,
}

pub struct Reader<'a> {
    bytes: &'a [u8],
    at: usize,
}

impl<'a> Reader<'a> {
    pub fn new(bytes: &'a [u8]) -> Self {
        Self { bytes, at: 0 }
    }

    fn take(&mut self, length: usize) -> Result<&'a [u8], FrameError> {
        let end = self
            .at
            .checked_add(length)
            .filter(|end| *end <= self.bytes.len());
        let Some(end) = end else {
            return Err(FrameError::new("提前结束"));
        };
        let slice = &self.bytes[self.at..end];
        self.at = end;
        Ok(slice)
    }

    pub fn u8(&mut self) -> Result<u8, FrameError> {
        Ok(self.take(1)?[0])
    }

    pub fn u16(&mut self) -> Result<u16, FrameError> {
        let bytes = self.take(2)?;
        Ok(u16::from_le_bytes([bytes[0], bytes[1]]))
    }

    pub fn u32(&mut self) -> Result<u32, FrameError> {
        let bytes = self.take(4)?;
        Ok(u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]))
    }

    pub fn text(&mut self, length: usize) -> Result<&'a str, FrameError> {
        std::str::from_utf8(self.take(length)?).map_err(|_| FrameError::new("文字不是 UTF-8"))
    }

    pub fn color(&mut self) -> Result<Color, FrameError> {
        match self.u8()? {
            0 => Ok(Color::Default),
            1 => Ok(Color::Palette(self.u8()?)),
            2 => {
                let rgb = self.take(3)?;
                Ok(Color::Rgb(rgb[0], rgb[1], rgb[2]))
            }
            tag => Err(FrameError::new(format!("未知颜色标记 {tag}"))),
        }
    }

    pub fn header(&mut self) -> Result<Header, FrameError> {
        let version = self.u8()?;
        if version != VERSION {
            return Err(FrameError::new(format!("未知版本 {version}")));
        }
        let kind = match self.u8()? {
            1 => Kind::Snapshot,
            2 => Kind::Delta,
            3 => Kind::Size,
            code => return Err(FrameError::new(format!("未知帧类型 {code}"))),
        };
        let cols = self.u16()?;
        let rows = self.u16()?;
        self.u16()?;
        if cols == 0 || rows == 0 {
            return Err(FrameError::new("网格为空"));
        }
        Ok(Header { kind, cols, rows })
    }

    /// 快照与增量的帧体开头：光标、模式位、标题、行数。
    pub fn screen(&mut self) -> Result<Screen<'a>, FrameError> {
        let flags = self.u8()?;
        let x = self.u16()?;
        let y = self.u16()?;
        let cursor = self.u8()?;
        let shape = match (cursor >> 1) & 3 {
            0 => CursorShape::Bar,
            1 => CursorShape::Block,
            2 => CursorShape::Underline,
            _ => CursorShape::BlockHollow,
        };
        let modes = self.u32()?;
        let title = if flags & 1 == 1 {
            let length = self.u32()? as usize;
            Some(self.text(length)?)
        } else {
            None
        };
        let lines = self.u16()?;
        Ok(Screen {
            cursor: Cursor {
                x,
                y,
                visible: cursor & 1 == 1,
                shape,
            },
            modes,
            title,
            lines,
            links: flags & 2 == 2,
        })
    }

    /// 跳过帧尾的链接区段（SIGO-193）：`u16 区段数`，逐区段 `u16 行`、`u16 起列`、`u16 格数`、`u16 URI 长` + URI。
    pub fn skip_links(&mut self) -> Result<(), FrameError> {
        for _ in 0..self.u16()? {
            self.take(6)?;
            let length = self.u16()?;
            self.text(usize::from(length))?;
        }
        Ok(())
    }

    pub fn finish(&self) -> Result<(), FrameError> {
        if self.at == self.bytes.len() {
            Ok(())
        } else {
            Err(FrameError::new("帧尾有多余字节"))
        }
    }
}
