ALTER TABLE roster_v2 ADD COLUMN communications INTEGER NOT NULL DEFAULT 0
 CHECK (communications IN (0, 1) AND (kind = 'people' OR communications = 0));
