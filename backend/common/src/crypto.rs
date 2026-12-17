use aes_gcm::{
    Aes256Gcm, Nonce,
    aead::{Aead, AeadCore, KeyInit, OsRng},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use thiserror::Error;

use crate::{config::required, error::InfraError};

pub const CHANNEL_KEY_ENV: &str = "CHANNEL_KEY_ENCRYPTION_KEY";
const NONCE_LEN: usize = 12;

#[derive(Debug, Error)]
pub enum CryptoError {
    #[error("加密失败")]
    Encrypt,
    #[error("解密失败：密文或主密钥不匹配")]
    Decrypt,
}

pub struct Sealed {
    pub ciphertext: Vec<u8>,
    pub nonce: Vec<u8>,
}

#[derive(Clone)]
pub struct SecretCipher {
    cipher: Aes256Gcm,
}

impl std::fmt::Debug for SecretCipher {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("SecretCipher(..)")
    }
}

impl SecretCipher {
    pub fn from_env() -> Result<Self, InfraError> {
        Self::from_base64(&required(CHANNEL_KEY_ENV)?)
    }

    pub fn from_base64(encoded: &str) -> Result<Self, InfraError> {
        let key = STANDARD.decode(encoded.trim()).map_err(|_| {
            InfraError::Config(format!("环境变量 {CHANNEL_KEY_ENV} 不是合法的 base64"))
        })?;
        Self::from_key(&key)
    }

    pub fn from_key(key: &[u8]) -> Result<Self, InfraError> {
        let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| {
            InfraError::Config(format!("环境变量 {CHANNEL_KEY_ENV} 解码后必须正好 32 字节"))
        })?;
        Ok(Self { cipher })
    }

    pub fn encrypt(&self, plaintext: &[u8]) -> Result<Sealed, CryptoError> {
        let nonce = Aes256Gcm::generate_nonce(&mut OsRng);
        let ciphertext = self
            .cipher
            .encrypt(&nonce, plaintext)
            .map_err(|_| CryptoError::Encrypt)?;
        Ok(Sealed {
            ciphertext,
            nonce: nonce.to_vec(),
        })
    }

    pub fn decrypt(&self, ciphertext: &[u8], nonce: &[u8]) -> Result<Vec<u8>, CryptoError> {
        if nonce.len() != NONCE_LEN {
            return Err(CryptoError::Decrypt);
        }
        self.cipher
            .decrypt(Nonce::from_slice(nonce), ciphertext)
            .map_err(|_| CryptoError::Decrypt)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cipher() -> SecretCipher {
        SecretCipher::from_key(&[7u8; 32]).unwrap()
    }

    #[test]
    fn round_trip() {
        let c = cipher();
        let sealed = c.encrypt(b"sk-proj-abcdef123456").unwrap();
        assert_eq!(sealed.nonce.len(), NONCE_LEN);
        assert_ne!(sealed.ciphertext, b"sk-proj-abcdef123456");
        let plain = c.decrypt(&sealed.ciphertext, &sealed.nonce).unwrap();
        assert_eq!(plain, b"sk-proj-abcdef123456");
    }

    #[test]
    fn nonce_is_random() {
        let c = cipher();
        let a = c.encrypt(b"same").unwrap();
        let b = c.encrypt(b"same").unwrap();
        assert_ne!(a.nonce, b.nonce);
        assert_ne!(a.ciphertext, b.ciphertext);
    }

    #[test]
    fn rejects_wrong_key_and_tamper() {
        let sealed = cipher().encrypt(b"secret").unwrap();
        let other = SecretCipher::from_key(&[8u8; 32]).unwrap();
        assert!(other.decrypt(&sealed.ciphertext, &sealed.nonce).is_err());
        let mut tampered = sealed.ciphertext.clone();
        tampered[0] ^= 1;
        assert!(cipher().decrypt(&tampered, &sealed.nonce).is_err());
        assert!(cipher().decrypt(&sealed.ciphertext, &[0u8; 5]).is_err());
    }

    #[test]
    fn rejects_bad_key_length() {
        assert!(SecretCipher::from_key(&[0u8; 16]).is_err());
        assert!(SecretCipher::from_base64("not base64!!").is_err());
    }
}
