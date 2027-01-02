pub mod dimensions;
pub mod form;

use common::{billing::ImageSize, sse::SseEvent, upstream::Protocol};
use serde_json::Value;

use crate::error::GatewayError;

const MAX_IMAGES: i32 = 10;
const RASTER_FORMATS: [&str; 3] = ["png", "jpeg", "webp"];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImageAction {
    Generate,
    Edit,
}

impl ImageAction {
    pub fn path(self) -> &'static str {
        match self {
            Self::Generate => "generations",
            Self::Edit => "edits",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ImageRequest {
    pub size: Option<ImageSize>,
    pub count: i32,
}

pub fn openai_request(body: &Value) -> Result<ImageRequest, GatewayError> {
    let count = match body.get("n") {
        None | Some(Value::Null) => 1,
        Some(value) => integer(value)
            .filter(|count| (1..=MAX_IMAGES).contains(count))
            .ok_or_else(|| GatewayError::invalid("The n parameter must be between 1 and 10"))?,
    };
    if let Some(format) = body.get("output_format").and_then(Value::as_str)
        && !RASTER_FORMATS.contains(&format)
    {
        return Err(GatewayError::invalid(
            "Only png, jpeg and webp are supported for output_format",
        ));
    }
    if body.get("deferred").is_some_and(is_true) || body.get("output").is_some_and(Value::is_object)
    {
        return Err(GatewayError::invalid(
            "Deferred generation and custom output uploads are not supported",
        ));
    }
    let resolution = match body.get("resolution").and_then(Value::as_str) {
        None => None,
        Some(raw) => Some(resolution_size(raw).ok_or_else(|| {
            GatewayError::invalid("The resolution parameter must be 1k, 1.5k, 2k or 4k")
        })?),
    };
    let size = match body.get("size").and_then(Value::as_str).map(str::trim) {
        None | Some("" | "auto") => None,
        Some(raw) => Some(pixel_size(raw).ok_or_else(|| {
            GatewayError::invalid("The size parameter must be auto or WIDTHxHEIGHT")
        })?),
    };
    Ok(ImageRequest {
        size: size.max(resolution),
        count,
    })
}

pub fn gemini_request(body: &Value) -> Result<ImageRequest, GatewayError> {
    let configs: Vec<&Value> = ["generationConfig", "generation_config"]
        .iter()
        .filter_map(|key| body.get(*key))
        .collect();
    let images: Vec<&Value> = configs
        .iter()
        .flat_map(|config| ["imageConfig", "image_config"].map(|key| config.get(key)))
        .flatten()
        .collect();
    let mut size = None;
    for raw in images
        .iter()
        .flat_map(|config| ["imageSize", "image_size"].map(|key| config.get(key)))
        .flatten()
        .filter(|value| !value.is_null())
    {
        let parsed = raw.as_str().and_then(named_size).ok_or_else(|| {
            GatewayError::invalid("imageSize must be one of 512, 1K, 2K, 4K or 8K")
        })?;
        size = size.max(Some(parsed));
    }
    let count = configs
        .iter()
        .flat_map(|config| ["candidateCount", "candidate_count"].map(|key| config.get(key)))
        .flatten()
        .filter_map(integer)
        .max()
        .unwrap_or(1)
        .clamp(1, MAX_IMAGES);
    Ok(ImageRequest { size, count })
}

fn is_true(value: &Value) -> bool {
    match value {
        Value::Bool(flag) => *flag,
        Value::String(text) => text.trim().eq_ignore_ascii_case("true"),
        _ => false,
    }
}

fn resolution_size(raw: &str) -> Option<ImageSize> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "1k" => Some(ImageSize::K1),
        "1.5k" | "2k" => Some(ImageSize::K2),
        "4k" => Some(ImageSize::K4),
        _ => None,
    }
}

fn integer(value: &Value) -> Option<i32> {
    let number = match value {
        Value::String(text) => text.trim().parse().ok()?,
        other => other.as_i64()?,
    };
    i32::try_from(number).ok()
}

fn pixel_size(raw: &str) -> Option<ImageSize> {
    let (width, height) = raw.split_once(['x', 'X'])?;
    let edge = |text: &str| {
        text.trim()
            .parse::<u32>()
            .ok()
            .filter(|edge| *edge > 0)
            .map(u64::from)
    };
    Some(ImageSize::from_pixels(edge(width)? * edge(height)?))
}

fn named_size(raw: &str) -> Option<ImageSize> {
    match raw.trim().to_ascii_uppercase().as_str() {
        "512" | "512PX" | "0.5K" | "1K" => Some(ImageSize::K1),
        "2K" => Some(ImageSize::K2),
        "4K" => Some(ImageSize::K4),
        "8K" => Some(ImageSize::K8),
        _ => None,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Images {
    pub size: ImageSize,
    pub count: i32,
}

#[derive(Debug, Clone)]
pub struct ImageTally {
    request: ImageRequest,
    count: i32,
    size: Option<ImageSize>,
}

impl ImageTally {
    pub fn new(request: ImageRequest) -> Self {
        Self {
            request,
            count: 0,
            size: None,
        }
    }

    pub fn total(&self) -> Option<Images> {
        let actual = self.size.or(self.request.size).unwrap_or(ImageSize::K1);
        (self.count > 0).then(|| Images {
            size: self.request.size.map_or(actual, |cap| cap.min(actual)),
            count: self.count,
        })
    }

    pub fn complete(&self) -> bool {
        self.count >= self.request.count
    }

    pub fn add_full(&mut self, protocol: Protocol, json: &Value) {
        if protocol == Protocol::Gemini {
            self.add_gemini(json);
            return;
        }
        let reported = json
            .get("size")
            .and_then(Value::as_str)
            .and_then(pixel_size);
        for item in json
            .get("data")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            self.add_openai(item, reported);
        }
    }

    pub fn add_event(&mut self, protocol: Protocol, event: &SseEvent) {
        let Ok(json) = serde_json::from_str::<Value>(event.data.trim()) else {
            return;
        };
        if protocol == Protocol::Gemini {
            self.add_gemini(&json);
        } else if json
            .get("type")
            .and_then(Value::as_str)
            .is_some_and(|kind| kind.ends_with(".completed"))
        {
            let reported = json
                .get("size")
                .and_then(Value::as_str)
                .and_then(pixel_size);
            self.add_openai(&json, reported);
        }
    }

    fn add_openai(&mut self, item: &Value, reported: Option<ImageSize>) {
        let text = |key: &str| {
            item.get(key)
                .and_then(Value::as_str)
                .filter(|text| !text.is_empty())
        };
        if let Some(data) = text("b64_json") {
            self.add(dimensions::size_of(data).or(reported));
        } else if text("url").is_some() {
            self.add(reported);
        }
    }

    fn add_gemini(&mut self, json: &Value) {
        let parts = json
            .get("candidates")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|candidate| candidate.pointer("/content/parts")?.as_array())
            .flatten()
            .filter(|part| part.get("thought").and_then(Value::as_bool) != Some(true));
        for part in parts {
            let Some(inline) = part.get("inlineData").or_else(|| part.get("inline_data")) else {
                continue;
            };
            let is_image = inline
                .get("mimeType")
                .or_else(|| inline.get("mime_type"))
                .and_then(Value::as_str)
                .is_some_and(|mime| mime.starts_with("image/"));
            if let Some(data) = inline
                .get("data")
                .and_then(Value::as_str)
                .filter(|data| is_image && !data.is_empty())
            {
                self.add(dimensions::size_of(data));
            }
        }
    }

    fn add(&mut self, size: Option<ImageSize>) {
        self.count += 1;
        self.size = self.size.max(size);
    }
}

#[cfg(test)]
mod tests {
    use base64::{Engine, engine::general_purpose::STANDARD};
    use serde_json::json;

    use super::*;

    fn png(width: u32, height: u32) -> String {
        let mut bytes = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        bytes.extend(width.to_be_bytes());
        bytes.extend(height.to_be_bytes());
        STANDARD.encode(bytes)
    }

    fn event(data: Value) -> SseEvent {
        SseEvent {
            event: None,
            data: data.to_string(),
        }
    }

    #[test]
    fn openai_sizes_and_counts() {
        let parse = |body| openai_request(&body);
        let request = parse(json!({"size": "3840x2160", "n": 2})).unwrap();
        assert_eq!((request.size, request.count), (Some(ImageSize::K4), 2));
        assert_eq!(parse(json!({"size": "auto"})).unwrap().size, None);
        assert_eq!(parse(json!({"n": "3"})).unwrap().count, 3);
        for bad in [
            json!({"n": 0}),
            json!({"n": 11}),
            json!({"n": "x"}),
            json!({"size": "2K"}),
            json!({"size": "0x9"}),
            json!({"output_format": "svg"}),
        ] {
            assert!(parse(bad).is_err());
        }
    }

    #[test]
    fn grok_resolution_sets_the_size_even_for_links() {
        let charged = |body: Value| {
            let mut tally = ImageTally::new(openai_request(&body).unwrap());
            tally.add_full(
                Protocol::OpenAi,
                &json!({"data": [{"url": "https://x/1.jpg"}, {"url": "https://x/2.jpg"}]}),
            );
            let images = tally.total().unwrap();
            (images.size, images.count)
        };
        assert_eq!(charged(json!({"n": 2})), (ImageSize::K1, 2));
        assert_eq!(charged(json!({"resolution": "1k"})), (ImageSize::K1, 2));
        assert_eq!(charged(json!({"resolution": "1.5k"})), (ImageSize::K2, 2));
        assert_eq!(
            charged(json!({"resolution": "2K", "size": "1024x1024"})),
            (ImageSize::K2, 2)
        );
        for bad in [
            json!({"resolution": "9k"}),
            json!({"deferred": true}),
            json!({"deferred": "true"}),
            json!({"output": {"upload_urls": ["https://x"]}}),
        ] {
            assert!(openai_request(&bad).is_err());
        }
        assert!(openai_request(&json!({"deferred": false, "output": null})).is_ok());
    }

    #[test]
    fn gemini_size_is_read_in_both_spellings() {
        let size = |config: Value| gemini_request(&json!({"generationConfig": config}));
        let camel = size(json!({"imageConfig": {"imageSize": "4K"}})).unwrap();
        assert_eq!(camel.size, Some(ImageSize::K4));
        let mixed = gemini_request(&json!({
            "generationConfig": {"imageConfig": {"imageSize": "1K"}},
            "generation_config": {"image_config": {"image_size": "8K"}},
        }))
        .unwrap();
        assert_eq!(mixed.size, Some(ImageSize::K8));
        let default = gemini_request(&json!({})).unwrap();
        assert_eq!((default.size, default.count), (None, 1));
        assert!(size(json!({"imageConfig": {"imageSize": "3K"}})).is_err());
    }

    #[test]
    fn charges_the_actual_size_but_never_more_than_requested() {
        let charged = |requested, width, height| {
            let mut tally = ImageTally::new(ImageRequest {
                size: requested,
                count: 1,
            });
            tally.add_full(
                Protocol::OpenAi,
                &json!({"data": [{"b64_json": png(width, height)}]}),
            );
            tally.total().unwrap().size
        };
        assert_eq!(charged(None, 2048, 2048), ImageSize::K2);
        assert_eq!(charged(Some(ImageSize::K4), 1024, 1024), ImageSize::K1);
        assert_eq!(charged(Some(ImageSize::K1), 2048, 2048), ImageSize::K1);
    }

    #[test]
    fn gemini_skips_thoughts_and_text() {
        let mut tally = ImageTally::new(gemini_request(&json!({})).unwrap());
        assert_eq!(tally.total(), None);
        tally.add_event(
            Protocol::Gemini,
            &event(json!({"candidates": [{"content": {"parts": [
                {"text": "hi"},
                {"thought": true, "inlineData": {"mimeType": "image/png", "data": png(1024, 1024)}},
                {"inlineData": {"mimeType": "image/png", "data": png(4096, 4096)}},
            ]}}]})),
        );
        let images = tally.total().unwrap();
        assert_eq!((images.count, images.size), (1, ImageSize::K4));
    }

    #[test]
    fn only_completed_openai_events_count() {
        let mut tally = ImageTally::new(openai_request(&json!({"n": 2})).unwrap());
        for kind in ["partial_image", "completed"] {
            tally.add_event(
                Protocol::OpenAi,
                &event(json!({"type": format!("image_generation.{kind}"), "b64_json": png(1024, 1024)})),
            );
        }
        assert_eq!(tally.total().unwrap().count, 1);
        assert!(!tally.complete());
    }
}
