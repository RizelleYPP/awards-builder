CREATE TABLE IF NOT EXISTS award_records (
  collection VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  id VARCHAR(160) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  lookup_key VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NULL,
  document JSON NOT NULL,
  PRIMARY KEY (collection, id),
  UNIQUE KEY unique_lookup (collection, lookup_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
