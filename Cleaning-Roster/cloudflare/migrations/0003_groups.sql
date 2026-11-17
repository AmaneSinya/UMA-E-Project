-- Preserve the original roster table as a migration backup. No existing rows are deleted.
CREATE TABLE roster_v2 (
 id TEXT PRIMARY KEY,
 kind TEXT NOT NULL CHECK(kind IN ('areas','people')),
 name TEXT NOT NULL,
 category TEXT CHECK(category IN ('4생','7생','All')),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 deleted_at TEXT,
 CHECK(kind='areas' OR category IS NULL OR category IN ('4생','7생'))
);
INSERT INTO roster_v2(id,kind,name,created_at,deleted_at) SELECT id,kind,name,created_at,deleted_at FROM roster;
CREATE INDEX roster_v2_kind ON roster_v2(kind,deleted_at);
CREATE UNIQUE INDEX roster_v2_people_name ON roster_v2(name,COALESCE(category,'')) WHERE kind='people' AND deleted_at IS NULL;
