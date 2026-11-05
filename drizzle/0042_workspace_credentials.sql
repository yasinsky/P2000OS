-- Provider keys a workspace connects itself. The key is stored encrypted (AES-GCM); only the last
-- four characters are kept readable so the page can show which key is connected.
CREATE TABLE IF NOT EXISTS `workspace_credentials` (
  `provider` text PRIMARY KEY NOT NULL,
  `ciphertext` text NOT NULL,
  `iv` text NOT NULL,
  `last4` text NOT NULL,
  `status` text NOT NULL DEFAULT 'unchecked',
  `checked_at` text,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL
);
