CREATE TABLE roster (
 id TEXT PRIMARY KEY,
 kind TEXT NOT NULL CHECK (kind IN ('areas', 'people')),
 name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(kind,name)
);
CREATE INDEX roster_kind ON roster(kind);
