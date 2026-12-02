use image::codecs::{gif::GifDecoder, png::PngDecoder, webp::WebPDecoder};
use image::{AnimationDecoder, ImageDecoder, ImageFormat, ImageReader, Limits};
use napi::bindgen_prelude::{AsyncTask, Buffer};
use napi::{Env, Result, Task};
use napi_derive::napi;
use std::io::Cursor;

pub struct ClipboardImage {
    data: Buffer,
    mime: String,
}

impl Task for ClipboardImage {
    type Output = bool;
    type JsValue = bool;

    fn compute(&mut self) -> Result<bool> {
        Ok(valid(&self.data, &self.mime))
    }

    fn resolve(&mut self, _: Env, valid: bool) -> Result<bool> {
        Ok(valid)
    }
}

const MAX_PIXELS: u64 = 16 * 1024 * 1024;

fn complete_png(mut chunks: &[u8]) -> bool {
    if !chunks.starts_with(b"\x89PNG\r\n\x1a\n") {
        return false;
    }
    chunks = &chunks[8..];
    while chunks.len() >= 12 {
        let (length, rest) = chunks.split_at(4);
        let length = u32::from_be_bytes(length.try_into().expect("length field"));
        let Some((payload, rest)) = rest.split_at_checked((length as usize).saturating_add(4))
        else {
            return false;
        };
        let Some((checksum, tail)) = rest.split_at_checked(4) else {
            return false;
        };
        if crc32fast::hash(payload).to_be_bytes() != checksum {
            return false;
        }
        if payload.starts_with(b"IEND") {
            return length == 0 && tail.is_empty();
        }
        chunks = tail;
    }
    false
}

fn dimensions_ok(decoder: &impl ImageDecoder) -> bool {
    let (width, height) = decoder.dimensions();
    width > 0 && height > 0 && u64::from(width) * u64::from(height) <= MAX_PIXELS
}

fn frames_ok(frames: image::Frames<'_>) -> bool {
    let mut count = 0;
    let mut pixels = 0;
    for frame in frames {
        let Ok(frame) = frame else {
            return false;
        };
        count += 1;
        pixels += u64::from(frame.buffer().width()) * u64::from(frame.buffer().height());
        if count > 512 || pixels > MAX_PIXELS {
            return false;
        }
    }
    count > 0
}

fn valid(data: &[u8], mime: &str) -> bool {
    if data.len() > 8 * 1024 * 1024 {
        return false;
    }
    let mut limits = Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    limits.max_alloc = Some(96 * 1024 * 1024);
    match mime {
        "image/png" if complete_png(data) => {
            let Ok(decoder) = PngDecoder::with_limits(Cursor::new(data), limits) else {
                return false;
            };
            if !dimensions_ok(&decoder) {
                return false;
            }
            match decoder.is_apng() {
                Ok(true) => decoder
                    .apng()
                    .is_ok_and(|decoder| frames_ok(decoder.into_frames())),
                Ok(false) => image::DynamicImage::from_decoder(decoder).is_ok(),
                Err(_) => false,
            }
        }
        "image/gif" if data.ends_with(&[0x3b]) => {
            let Ok(mut decoder) = GifDecoder::new(Cursor::new(data)) else {
                return false;
            };
            dimensions_ok(&decoder)
                && decoder.set_limits(limits).is_ok()
                && frames_ok(decoder.into_frames())
        }
        "image/webp"
            if data.len() >= 12
                && data.starts_with(b"RIFF")
                && u32::from_le_bytes(data[4..8].try_into().expect("length field")) as usize
                    == data.len() - 8 =>
        {
            let Ok(mut decoder) = WebPDecoder::new(Cursor::new(data)) else {
                return false;
            };
            if !dimensions_ok(&decoder) || decoder.set_limits(limits).is_err() {
                return false;
            }
            if decoder.has_animation() {
                frames_ok(decoder.into_frames())
            } else {
                image::DynamicImage::from_decoder(decoder).is_ok()
            }
        }
        "image/jpeg" if data.ends_with(&[0xff, 0xd9]) => {
            let mut reader = ImageReader::with_format(Cursor::new(data), ImageFormat::Jpeg);
            reader.limits(limits);
            reader.into_decoder().is_ok_and(|decoder| {
                dimensions_ok(&decoder) && image::DynamicImage::from_decoder(decoder).is_ok()
            })
        }
        _ => false,
    }
}

/// 在 libuv 工作线程验证图片，保持 Companion 的信号和终端输入可被及时处理。
#[napi]
pub fn validate_clipboard_image(data: Buffer, mime: String) -> AsyncTask<ClipboardImage> {
    AsyncTask::new(ClipboardImage { data, mime })
}
