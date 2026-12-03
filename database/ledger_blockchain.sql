-- SHA-256 hash-chained ledger (run once on existing MySQL databases).
ALTER TABLE transactions
  ADD COLUMN block_height BIGINT UNSIGNED NULL,
  ADD COLUMN prev_hash    CHAR(64) NULL,
  ADD COLUMN block_hash   CHAR(64) NULL,
  ADD UNIQUE KEY transactions_block_height_key (block_height);

CREATE TABLE IF NOT EXISTS ledger_chain_state (
  id         TINYINT UNSIGNED NOT NULL,
  tip_height BIGINT UNSIGNED  NOT NULL DEFAULT 0,
  tip_hash   CHAR(64)         NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id)
) ENGINE=InnoDB;

INSERT IGNORE INTO ledger_chain_state (id, tip_height, tip_hash)
VALUES (1, 0, '0000000000000000000000000000000000000000000000000000000000000000');
-- Then open /ledger and click "Seal older transactions" to chain existing rows.
