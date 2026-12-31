use std::{fmt::Write as _, io::Write as _};

use aes_gcm::{
    Aes256Gcm, KeyInit, Nonce,
    aead::{Aead, Payload},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use flate2::{Compression, write::GzEncoder};
use hkdf::Hkdf;
use p256::{PublicKey, ecdh::EphemeralSecret, elliptic_curve::sec1::ToEncodedPoint};
use rand_core::{OsRng, RngCore};
use sha2::{Digest, Sha256};

pub const ID_LEN: usize = 43;
const ID_BYTES: usize = 32;
const KEY_BYTES: usize = 32;
const NONCE_BYTES: usize = 12;
const COMPRESS_FROM_BYTES: usize = 1024;
const HKDF_INFO: &[u8] = b"nexai-api-v1";
const PLAIN: u8 = 0;
const GZIP: u8 = 1;

#[derive(Debug, Clone, Copy)]
pub enum Part {
    RequestHead,
    RequestBody,
}

impl Part {
    fn label(self) -> &'static str {
        match self {
            Self::RequestHead => "head",
            Self::RequestBody => "body",
        }
    }
}

#[derive(Clone, PartialEq, Eq)]
pub struct Keys {
    request: [u8; KEY_BYTES],
    response: [u8; KEY_BYTES],
}

pub struct Agreement {
    pub id: String,
    pub server_key: Vec<u8>,
    pub keys: Keys,
}

pub fn agree(client_key: &[u8]) -> Option<Agreement> {
    let client = PublicKey::from_sec1_bytes(client_key).ok()?;
    let secret = EphemeralSecret::random(&mut OsRng);
    let server_key = secret
        .public_key()
        .to_encoded_point(false)
        .as_bytes()
        .to_vec();
    let shared = secret.diffie_hellman(&client);
    let keys = derive(shared.raw_secret_bytes(), client_key, &server_key)?;
    let mut id = [0u8; ID_BYTES];
    OsRng.fill_bytes(&mut id);
    Some(Agreement {
        id: URL_SAFE_NO_PAD.encode(id),
        server_key,
        keys,
    })
}

fn derive(shared: &[u8], client_key: &[u8], server_key: &[u8]) -> Option<Keys> {
    let salt = [client_key, server_key].concat();
    let mut material = [0u8; KEY_BYTES * 2];
    Hkdf::<Sha256>::new(Some(&salt), shared)
        .expand(HKDF_INFO, &mut material)
        .ok()?;
    Keys::from_bytes(&material)
}

pub fn digest(value: &str) -> String {
    Sha256::digest(value.as_bytes())
        .iter()
        .fold(String::with_capacity(64), |mut out, byte| {
            let _ = write!(out, "{byte:02x}");
            out
        })
}

impl Keys {
    pub fn to_bytes(&self) -> Vec<u8> {
        [self.request, self.response].concat()
    }

    pub fn from_bytes(bytes: &[u8]) -> Option<Self> {
        let (request, response) = bytes.split_at_checked(KEY_BYTES)?;
        Some(Self {
            request: request.try_into().ok()?,
            response: response.try_into().ok()?,
        })
    }

    pub fn open(&self, part: Part, context: &str, sealed: &[u8]) -> Option<Vec<u8>> {
        open(
            &self.request,
            &format!("{context}\n{}", part.label()),
            sealed,
        )
    }

    pub fn seal_response(&self, context: &str, status: u16, plain: &[u8]) -> Option<Vec<u8>> {
        let packed = pack(plain)?;
        seal(
            &self.response,
            &format!("{context}\nresponse\n{status}"),
            &packed,
        )
    }
}

fn pack(plain: &[u8]) -> Option<Vec<u8>> {
    if plain.len() < COMPRESS_FROM_BYTES {
        return Some([&[PLAIN], plain].concat());
    }
    let mut encoder = GzEncoder::new(vec![GZIP], Compression::fast());
    encoder.write_all(plain).ok()?;
    encoder.finish().ok()
}

fn seal(key: &[u8; KEY_BYTES], aad: &str, plain: &[u8]) -> Option<Vec<u8>> {
    let mut nonce = [0u8; NONCE_BYTES];
    OsRng.fill_bytes(&mut nonce);
    let sealed = Aes256Gcm::new_from_slice(key)
        .ok()?
        .encrypt(
            Nonce::from_slice(&nonce),
            Payload {
                msg: plain,
                aad: aad.as_bytes(),
            },
        )
        .ok()?;
    Some([nonce.as_slice(), &sealed].concat())
}

fn open(key: &[u8; KEY_BYTES], aad: &str, sealed: &[u8]) -> Option<Vec<u8>> {
    let (nonce, ciphertext) = sealed.split_at_checked(NONCE_BYTES)?;
    Aes256Gcm::new_from_slice(key)
        .ok()?
        .decrypt(
            Nonce::from_slice(nonce),
            Payload {
                msg: ciphertext,
                aad: aad.as_bytes(),
            },
        )
        .ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn keys() -> Keys {
        Keys {
            request: [1; KEY_BYTES],
            response: [2; KEY_BYTES],
        }
    }

    #[test]
    fn both_sides_derive_the_same_keys() {
        let client = EphemeralSecret::random(&mut OsRng);
        let client_key = client.public_key().to_encoded_point(false);
        let agreed = agree(client_key.as_bytes()).unwrap();
        let server = PublicKey::from_sec1_bytes(&agreed.server_key).unwrap();
        let shared = client.diffie_hellman(&server);
        let derived = derive(
            shared.raw_secret_bytes(),
            client_key.as_bytes(),
            &agreed.server_key,
        );
        assert!(derived == Some(agreed.keys));
        assert_eq!(agreed.id.len(), ID_LEN);
        assert!(agree(b"not a key").is_none());
        assert!(agree(&[4; 65]).is_none());
    }

    #[test]
    fn requests_only_open_in_their_own_context() {
        let keys = keys();
        let sealed = seal(&keys.request, "ctx\nhead", b"hello").unwrap();
        assert_eq!(
            keys.open(Part::RequestHead, "ctx", &sealed).as_deref(),
            Some(&b"hello"[..])
        );
        assert!(keys.open(Part::RequestBody, "ctx", &sealed).is_none());
        assert!(keys.open(Part::RequestHead, "other", &sealed).is_none());
        let mut tampered = sealed.clone();
        *tampered.last_mut().unwrap() ^= 1;
        assert!(keys.open(Part::RequestHead, "ctx", &tampered).is_none());
        assert!(keys.open(Part::RequestHead, "ctx", &sealed[..8]).is_none());
    }

    #[test]
    fn responses_are_bound_to_status_and_compressed_when_large() {
        let keys = keys();
        let small = keys.seal_response("ctx", 200, b"{}").unwrap();
        assert_eq!(
            open(&keys.response, "ctx\nresponse\n200", &small).unwrap(),
            [&[PLAIN], &b"{}"[..]].concat()
        );
        assert!(open(&keys.response, "ctx\nresponse\n403", &small).is_none());
        let large = keys.seal_response("ctx", 200, &[b'a'; 50_000]).unwrap();
        assert!(large.len() < 1_000);
        assert_eq!(
            open(&keys.response, "ctx\nresponse\n200", &large).unwrap()[0],
            GZIP
        );
    }
}
