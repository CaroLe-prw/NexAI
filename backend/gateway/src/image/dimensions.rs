use base64::{Engine, engine::general_purpose::STANDARD};
use common::billing::ImageSize;

const HEADER_CHARS: usize = 512 * 1024;

pub fn size_of(encoded: &str) -> Option<ImageSize> {
    let data = match encoded.split_once(";base64,") {
        Some((_, data)) => data,
        None => encoded,
    };
    let end = data.len().min(HEADER_CHARS) / 4 * 4;
    let header = STANDARD.decode(data.as_bytes().get(..end)?).ok()?;
    let (width, height) = png(&header)
        .or_else(|| webp(&header))
        .or_else(|| jpeg(&header))?;
    (width > 0 && height > 0).then(|| ImageSize::from_pixels(u64::from(width) * u64::from(height)))
}

fn png(bytes: &[u8]) -> Option<(u32, u32)> {
    if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") || bytes.get(12..16)? != b"IHDR" {
        return None;
    }
    let edge = |at: usize| Some(u32::from_be_bytes(bytes.get(at..at + 4)?.try_into().ok()?));
    Some((edge(16)?, edge(20)?))
}

fn jpeg(bytes: &[u8]) -> Option<(u32, u32)> {
    if !bytes.starts_with(&[0xFF, 0xD8]) {
        return None;
    }
    let word = |at: usize| Some(u16::from_be_bytes(bytes.get(at..at + 2)?.try_into().ok()?));
    let mut at = 2;
    loop {
        if *bytes.get(at)? != 0xFF {
            return None;
        }
        let marker = *bytes.get(at + 1)?;
        match marker {
            0xFF => at += 1,
            0x01 | 0xD0..=0xD7 => at += 2,
            0xC0..=0xC3 | 0xC5..=0xC7 | 0xC9..=0xCB | 0xCD..=0xCF => {
                return Some((u32::from(word(at + 7)?), u32::from(word(at + 5)?)));
            }
            0xD9 | 0xDA => return None,
            _ => at += 2 + usize::from(word(at + 2)?),
        }
    }
}

fn webp(bytes: &[u8]) -> Option<(u32, u32)> {
    if !bytes.starts_with(b"RIFF") || bytes.get(8..12)? != b"WEBP" {
        return None;
    }
    let little = |at: usize, len: usize| {
        let raw = bytes.get(at..at + len)?;
        Some(
            raw.iter()
                .rev()
                .fold(0_u32, |sum, b| sum << 8 | u32::from(*b)),
        )
    };
    match bytes.get(12..16)? {
        b"VP8X" => Some((little(24, 3)? + 1, little(27, 3)? + 1)),
        b"VP8L" => {
            let packed = little(21, 4)?;
            Some(((packed & 0x3FFF) + 1, (packed >> 14 & 0x3FFF) + 1))
        }
        b"VP8 " => Some((little(26, 2)? & 0x3FFF, little(28, 2)? & 0x3FFF)),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tier(bytes: &[u8]) -> Option<ImageSize> {
        size_of(&STANDARD.encode(bytes))
    }

    #[test]
    fn reads_jpeg_after_metadata() {
        let mut bytes = vec![0xFF, 0xD8, 0xFF, 0xE1, 0x00, 0x06, 1, 2, 3, 4];
        bytes.extend([
            0xFF, 0xC0, 0x00, 0x11, 0x08, 0x08, 0x70, 0x0F, 0x00, 3, 0, 0,
        ]);
        assert_eq!(jpeg(&bytes), Some((3840, 2160)));
        assert_eq!(tier(&bytes), Some(ImageSize::K4));
    }

    #[test]
    fn reads_webp_variants() {
        let mut extended = b"RIFF\0\0\0\0WEBPVP8X\0\0\0\0\0\0\0\0".to_vec();
        extended.extend([0xFF, 0x07, 0x00, 0xFF, 0x07, 0x00]);
        assert_eq!(webp(&extended), Some((2048, 2048)));
        let mut lossless = b"RIFF\0\0\0\0WEBPVP8L\0\0\0\0\x2F".to_vec();
        lossless.extend((1023_u32 | 1023 << 14).to_le_bytes());
        assert_eq!(webp(&lossless), Some((1024, 1024)));
        let mut lossy = b"RIFF\0\0\0\0WEBPVP8 \0\0\0\0\0\0\0\x9D\x01\x2A".to_vec();
        lossy.extend([0x00, 0x04, 0x00, 0x04]);
        assert_eq!(webp(&lossy), Some((1024, 1024)));
    }

    #[test]
    fn broken_images_have_no_size() {
        for bytes in [
            &b"hello world!"[..],
            b"",
            b"\x89PNG\r\n\x1a\n",
            &[0xFF, 0xD8, 0xFF],
        ] {
            assert_eq!(tier(bytes), None);
        }
        assert_eq!(size_of("not base64 at all***"), None);
    }
}
