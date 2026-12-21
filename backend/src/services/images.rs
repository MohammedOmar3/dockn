//! Photo processing: upright, metadata-free JPEGs at two sizes.

use crate::error::AppError;

pub const FULL_MAX: u32 = 2560;
pub const THUMB_MAX: u32 = 640;
pub const JPEG_QUALITY: u8 = 82;
/// Longest side we will decode; bigger files could exhaust memory.
pub const MAX_SIDE: u32 = 12_000;

pub struct Processed {
    pub full: Vec<u8>,
    pub thumb: Vec<u8>,
    pub width: u32,
    pub height: u32,
}

fn not_an_image() -> AppError {
    AppError::BadRequest("That file isn’t a JPEG, PNG or WebP image.".into())
}

/// EXIF orientation (1 to 8), or 1 when the file has none.
fn orientation(bytes: &[u8]) -> u32 {
    exif::Reader::new()
        .read_from_container(&mut std::io::Cursor::new(bytes))
        .ok()
        .and_then(|e| e.get_field(exif::Tag::Orientation, exif::In::PRIMARY).and_then(|f| f.value.get_uint(0)))
        .unwrap_or(1)
}

fn upright(img: image::DynamicImage, orientation: u32) -> image::DynamicImage {
    match orientation {
        2 => img.fliph(),
        3 => img.rotate180(),
        4 => img.flipv(),
        5 => img.rotate90().fliph(),
        6 => img.rotate90(),
        7 => img.rotate270().fliph(),
        8 => img.rotate270(),
        _ => img,
    }
}

fn fit(img: &image::DynamicImage, max: u32) -> image::DynamicImage {
    if img.width().max(img.height()) <= max {
        img.clone()
    } else {
        img.resize(max, max, image::imageops::FilterType::Lanczos3)
    }
}

fn jpeg(img: &image::DynamicImage) -> Result<Vec<u8>, AppError> {
    let mut out = Vec::new();
    let encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, JPEG_QUALITY);
    img.to_rgb8()
        .write_with_encoder(encoder)
        .map_err(|e| AppError::Internal(anyhow::anyhow!("encode jpeg: {e}")))?;
    Ok(out)
}

/// Decode, turn upright, drop all metadata (by re-encoding) and produce the full and thumbnail JPEGs.
pub fn process(bytes: &[u8]) -> Result<Processed, AppError> {
    let format = image::guess_format(bytes).map_err(|_| not_an_image())?;
    if !matches!(format, image::ImageFormat::Jpeg | image::ImageFormat::Png | image::ImageFormat::WebP) {
        return Err(not_an_image());
    }
    let mut reader = image::ImageReader::with_format(std::io::Cursor::new(bytes), format);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(MAX_SIDE);
    limits.max_image_height = Some(MAX_SIDE);
    limits.max_alloc = Some(512 * 1024 * 1024);
    reader.limits(limits);
    let decoded = reader.decode().map_err(|e| match e {
        image::ImageError::Limits(_) => AppError::BadRequest("That photo is too large to open. Try one under 12,000 pixels wide.".into()),
        _ => not_an_image(),
    })?;
    let img = upright(decoded, if format == image::ImageFormat::Jpeg { orientation(bytes) } else { 1 });
    let full = fit(&img, FULL_MAX);
    let thumb = fit(&img, THUMB_MAX);
    Ok(Processed { full: jpeg(&full)?, thumb: jpeg(&thumb)?, width: full.width(), height: full.height() })
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageBuffer, ImageFormat, Rgb};
    use std::io::Cursor;

    fn encode(w: u32, h: u32, fmt: ImageFormat) -> Vec<u8> {
        let img: ImageBuffer<Rgb<u8>, Vec<u8>> = ImageBuffer::from_fn(w, h, |x, _| Rgb([(x % 255) as u8, 80, 160]));
        let mut out = Cursor::new(Vec::new());
        img.write_to(&mut out, fmt).unwrap();
        out.into_inner()
    }

    /// A JPEG carrying EXIF Orientation=6 (rotate 90° clockwise) and a GPS tag.
    fn jpeg_with_exif(w: u32, h: u32) -> Vec<u8> {
        use exif::{experimental::Writer, Field, In, Tag, Value};
        let jpeg = encode(w, h, ImageFormat::Jpeg);
        let orientation = Field { tag: Tag::Orientation, ifd_num: In::PRIMARY, value: Value::Short(vec![6]) };
        let gps = Field { tag: Tag::GPSLatitudeRef, ifd_num: In::PRIMARY, value: Value::Ascii(vec![b"N".to_vec()]) };
        let mut writer = Writer::new();
        writer.push_field(&orientation);
        writer.push_field(&gps);
        let mut tiff = Cursor::new(Vec::new());
        writer.write(&mut tiff, false).unwrap();
        let tiff = tiff.into_inner();
        let mut app1 = b"Exif\0\0".to_vec();
        app1.extend_from_slice(&tiff);
        let len = (app1.len() + 2) as u16;
        let mut out = vec![0xFF, 0xD8, 0xFF, 0xE1];
        out.extend_from_slice(&len.to_be_bytes());
        out.extend_from_slice(&app1);
        out.extend_from_slice(&jpeg[2..]);
        out
    }

    #[test]
    fn orientation_and_strip() {
        let input = jpeg_with_exif(40, 20);
        assert!(exif::Reader::new().read_from_container(&mut Cursor::new(&input)).is_ok(), "fixture has EXIF");
        let out = process(&input).unwrap();
        assert_eq!((out.width, out.height), (20, 40));
        let decoded = image::load_from_memory(&out.full).unwrap();
        assert_eq!((decoded.width(), decoded.height()), (20, 40));
        assert!(exif::Reader::new().read_from_container(&mut Cursor::new(&out.full)).is_err(), "no EXIF left");
    }

    #[test]
    fn resizes_long_side() {
        let out = process(&encode(3000, 1000, ImageFormat::Png)).unwrap();
        assert_eq!((out.width, out.height), (2560, 853));
        let thumb = image::load_from_memory(&out.thumb).unwrap();
        assert_eq!((thumb.width(), thumb.height()), (640, 213));
    }

    #[test]
    fn rejects_huge_dimensions() {
        let err = process(&encode(13_000, 4, ImageFormat::Png)).err().expect("rejected");
        assert!(matches!(err, AppError::BadRequest(ref m) if m == "That photo is too large to open. Try one under 12,000 pixels wide."));
    }

    #[test]
    fn rejects_other_files() {
        let err = process(b"GIF89a not really").err().expect("rejected");
        assert!(matches!(err, AppError::BadRequest(ref m) if m == "That file isn’t a JPEG, PNG or WebP image."));
    }
}
