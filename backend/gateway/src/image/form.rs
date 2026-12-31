use std::convert::Infallible;

use bytes::Bytes;
use serde_json::{Map, Value};
use uuid::Uuid;

use crate::error::GatewayError;

const MAX_PARTS: usize = 64;

#[derive(Debug, Clone)]
struct Part {
    name: String,
    file_name: Option<String>,
    content_type: Option<String>,
    data: Bytes,
}

#[derive(Debug, Clone)]
pub struct Form {
    boundary: String,
    parts: Vec<Part>,
}

impl Form {
    pub async fn parse(content_type: &str, body: Bytes) -> Result<Self, GatewayError> {
        let invalid = || GatewayError::invalid("The request body is not valid multipart form data");
        let boundary = multer::parse_boundary(content_type).map_err(|_| invalid())?;
        let stream = tokio_stream::once(Ok::<_, Infallible>(body));
        let mut multipart = multer::Multipart::new(stream, boundary);
        let mut parts = Vec::new();
        while let Some(field) = multipart.next_field().await.map_err(|_| invalid())? {
            if parts.len() == MAX_PARTS {
                return Err(GatewayError::invalid("The form has too many fields"));
            }
            parts.push(Part {
                name: field.name().ok_or_else(invalid)?.to_owned(),
                file_name: field.file_name().map(str::to_owned),
                content_type: field.content_type().map(ToString::to_string),
                data: field.bytes().await.map_err(|_| invalid())?,
            });
        }
        Ok(Self {
            boundary: format!("nexai{}", Uuid::new_v4().simple()),
            parts,
        })
    }

    pub fn fields(&self) -> Result<Value, GatewayError> {
        let mut fields = Map::new();
        for part in self.parts.iter().filter(|part| part.file_name.is_none()) {
            let text = std::str::from_utf8(&part.data)
                .map_err(|_| GatewayError::invalid("Form fields must be valid UTF-8 text"))?;
            let value = match (part.name.as_str(), text.trim()) {
                ("stream", "true") => Value::Bool(true),
                ("stream", "false" | "") => Value::Bool(false),
                _ => Value::String(text.to_owned()),
            };
            if fields.insert(part.name.clone(), value).is_some() && !part.name.ends_with("[]") {
                return Err(GatewayError::invalid(format!(
                    "The form field {} is repeated",
                    part.name
                )));
            }
        }
        Ok(Value::Object(fields))
    }

    pub fn content_type(&self) -> String {
        format!("multipart/form-data; boundary={}", self.boundary)
    }

    pub fn encode(&self, model: &str) -> Vec<u8> {
        let size: usize = self.parts.iter().map(|part| part.data.len() + 256).sum();
        let mut out = Vec::with_capacity(size);
        for part in &self.parts {
            let mut head = format!(
                "--{}\r\nContent-Disposition: form-data; name=\"{}\"",
                self.boundary,
                quoted(&part.name)
            );
            if let Some(file_name) = &part.file_name {
                head.push_str(&format!("; filename=\"{}\"", quoted(file_name)));
            }
            if let Some(content_type) = &part.content_type {
                head.push_str(&format!("\r\nContent-Type: {content_type}"));
            }
            head.push_str("\r\n\r\n");
            out.extend_from_slice(head.as_bytes());
            if part.name == "model" && part.file_name.is_none() {
                out.extend_from_slice(model.as_bytes());
            } else {
                out.extend_from_slice(&part.data);
            }
            out.extend_from_slice(b"\r\n");
        }
        out.extend_from_slice(format!("--{}--\r\n", self.boundary).as_bytes());
        out
    }
}

fn quoted(text: &str) -> String {
    text.replace('"', "%22")
        .replace('\r', "%0D")
        .replace('\n', "%0A")
}

#[cfg(test)]
mod tests {
    use super::*;

    const RAW: &str = "--b\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\nS001/gpt-image\r\n--b\r\nContent-Disposition: form-data; name=\"stream\"\r\n\r\ntrue\r\n--b\r\nContent-Disposition: form-data; name=\"image[]\"; filename=\"a.png\"\r\nContent-Type: image/png\r\n\r\n\u{1}\u{2}\r\n--b--\r\n";

    #[tokio::test]
    async fn rewrites_only_the_model() {
        let form = Form::parse("multipart/form-data; boundary=b", Bytes::from(RAW))
            .await
            .unwrap();
        let fields = form.fields().unwrap();
        assert_eq!(fields["model"], "S001/gpt-image");
        assert_eq!(fields["stream"], true);
        assert!(fields.get("image[]").is_none());
        let again = Form::parse(&form.content_type(), form.encode("up-model").into())
            .await
            .unwrap();
        assert_eq!(again.fields().unwrap()["model"], "up-model");
        let file = again.parts.iter().find(|p| p.name == "image[]").unwrap();
        assert_eq!(file.file_name.as_deref(), Some("a.png"));
        assert_eq!(file.content_type.as_deref(), Some("image/png"));
        assert_eq!(&file.data[..], b"\x01\x02");
    }

    #[tokio::test]
    async fn rejects_broken_or_repeated_fields() {
        assert!(Form::parse("application/json", Bytes::new()).await.is_err());
        assert!(
            Form::parse("multipart/form-data; boundary=x", Bytes::from(RAW))
                .await
                .is_err()
        );
        let repeated = "--b\r\nContent-Disposition: form-data; name=\"size\"\r\n\r\n1024x1024\r\n--b\r\nContent-Disposition: form-data; name=\"size\"\r\n\r\n3840x2160\r\n--b--\r\n";
        let form = Form::parse("multipart/form-data; boundary=b", Bytes::from(repeated))
            .await
            .unwrap();
        assert!(form.fields().is_err());
    }
}
