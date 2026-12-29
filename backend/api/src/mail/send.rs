use std::time::Duration;

use lettre::{
    AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor,
    message::{Mailbox, header::ContentType},
    transport::smtp::authentication::Credentials,
};

use super::settings::{MailConfig, TlsMode};
use crate::response::ApiError;

const SMTP_TIMEOUT: Duration = Duration::from_secs(15);

fn transport(config: &MailConfig) -> Result<AsyncSmtpTransport<Tokio1Executor>, ApiError> {
    let builder = match config.tls_mode {
        TlsMode::Tls => AsyncSmtpTransport::<Tokio1Executor>::relay(&config.host)
            .map_err(|_| ApiError::EmailSendFailed)?
            .port(config.port),
        TlsMode::StartTls => AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(&config.host)
            .map_err(|_| ApiError::EmailSendFailed)?
            .port(config.port),
        TlsMode::None => {
            AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous(&config.host).port(config.port)
        }
    };
    let transport = builder
        .credentials(Credentials::new(
            config.username.clone(),
            config.password.clone(),
        ))
        .timeout(Some(SMTP_TIMEOUT))
        .build();
    Ok(transport)
}

pub async fn send_html(
    config: &MailConfig,
    to: &str,
    subject: &str,
    text: &str,
    html: &str,
) -> Result<(), ApiError> {
    let from: Mailbox = config
        .from_address
        .parse()
        .map_err(|_| ApiError::EmailSendFailed)?;
    let from = if config.from_name.is_empty() {
        from
    } else {
        lettre::message::Mailbox::new(Some(config.from_name.clone()), from.email)
    };
    let to: Mailbox = to.parse().map_err(|_| ApiError::EmailSendFailed)?;
    let message = Message::builder()
        .from(from)
        .to(to)
        .subject(subject)
        .multipart(
            lettre::message::MultiPart::alternative()
                .singlepart(
                    lettre::message::SinglePart::builder()
                        .header(ContentType::TEXT_PLAIN)
                        .body(text.to_owned()),
                )
                .singlepart(
                    lettre::message::SinglePart::builder()
                        .header(ContentType::TEXT_HTML)
                        .body(html.to_owned()),
                ),
        )
        .map_err(|error| {
            tracing::error!(%error, "build email message failed");
            ApiError::EmailSendFailed
        })?;
    let transport = transport(config)?;
    transport.send(message).await.map_err(|error| {
        tracing::error!(%error, "send email failed");
        classify(&error)
    })?;
    Ok(())
}

fn classify(error: &lettre::transport::smtp::Error) -> ApiError {
    match error.status().map(u16::from) {
        Some(530 | 534 | 535) => ApiError::EmailAuthFailed,
        Some(500..=599) => ApiError::EmailRejected,
        Some(_) => ApiError::EmailSendFailed,
        None if error.is_client() => ApiError::EmailSendFailed,
        None => ApiError::EmailServerUnreachable,
    }
}
