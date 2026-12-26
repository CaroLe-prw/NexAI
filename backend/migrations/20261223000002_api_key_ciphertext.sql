ALTER TABLE api_keys
    ADD COLUMN key_ciphertext BYTEA,
    ADD COLUMN key_nonce      BYTEA,
    ADD CONSTRAINT api_keys_ciphertext_pair CHECK ((key_ciphertext IS NULL) = (key_nonce IS NULL));

COMMENT ON COLUMN api_keys.key_ciphertext IS '完整 Key 的 AES-256-GCM 密文，供用户随时复制；早期创建或已吊销的 Key 为空';
COMMENT ON COLUMN api_keys.key_nonce      IS '加密 key_ciphertext 使用的随机 nonce';
