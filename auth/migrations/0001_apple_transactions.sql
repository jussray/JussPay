CREATE TABLE IF NOT EXISTS apple_auth_transactions (
 state_hash TEXT PRIMARY KEY NOT NULL,
 browser_hash TEXT NOT NULL,
 nonce TEXT NOT NULL,
 expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS apple_auth_transactions_expiry ON apple_auth_transactions(expires_at);
