-- BUG-08: CREF on personal profile
ALTER TABLE users ADD COLUMN IF NOT EXISTS cref VARCHAR(32);

-- BUG-07: normalized name for global exercise uniqueness
ALTER TABLE exercises ADD COLUMN IF NOT EXISTS name_normalized VARCHAR(150) NOT NULL DEFAULT '';

CREATE OR REPLACE FUNCTION refresh_exercise_name_normalized() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.name_normalized := lower(unaccent(trim(regexp_replace(NEW.name, '\s+', ' ', 'g'))));
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS exercises_refresh_name_normalized ON exercises;
CREATE TRIGGER exercises_refresh_name_normalized
BEFORE INSERT OR UPDATE OF name ON exercises
FOR EACH ROW EXECUTE FUNCTION refresh_exercise_name_normalized();

-- Backfill normalized names
UPDATE exercises SET name = name;

-- Remap workout / session refs from duplicate globals onto the oldest canonical row
WITH ranked AS (
  SELECT id,
         name_normalized,
         ROW_NUMBER() OVER (PARTITION BY name_normalized ORDER BY created_at ASC, id ASC) AS rn,
         FIRST_VALUE(id) OVER (PARTITION BY name_normalized ORDER BY created_at ASC, id ASC) AS canonical_id
  FROM exercises
  WHERE owner_id IS NULL AND status = 'ACTIVE' AND name_normalized <> ''
),
dups AS (
  SELECT id, canonical_id FROM ranked WHERE rn > 1
)
UPDATE workout_exercises we
SET exercise_id = d.canonical_id
FROM dups d
WHERE we.exercise_id = d.id;

WITH ranked AS (
  SELECT id,
         name_normalized,
         ROW_NUMBER() OVER (PARTITION BY name_normalized ORDER BY created_at ASC, id ASC) AS rn,
         FIRST_VALUE(id) OVER (PARTITION BY name_normalized ORDER BY created_at ASC, id ASC) AS canonical_id
  FROM exercises
  WHERE owner_id IS NULL AND status = 'ACTIVE' AND name_normalized <> ''
),
dups AS (
  SELECT id, canonical_id FROM ranked WHERE rn > 1
)
UPDATE session_exercises se
SET exercise_id = d.canonical_id
FROM dups d
WHERE se.exercise_id = d.id;

-- Copy missing muscle links to canonical, then drop dup links
INSERT INTO exercise_muscles (exercise_id, muscle_id, role)
SELECT d.canonical_id, em.muscle_id, em.role
FROM exercise_muscles em
JOIN (
  SELECT id,
         FIRST_VALUE(id) OVER (PARTITION BY name_normalized ORDER BY created_at ASC, id ASC) AS canonical_id,
         ROW_NUMBER() OVER (PARTITION BY name_normalized ORDER BY created_at ASC, id ASC) AS rn
  FROM exercises
  WHERE owner_id IS NULL AND status = 'ACTIVE' AND name_normalized <> ''
) d ON em.exercise_id = d.id AND d.rn > 1
ON CONFLICT (exercise_id, muscle_id) DO NOTHING;

DELETE FROM exercise_muscles em
USING (
  SELECT id,
         ROW_NUMBER() OVER (PARTITION BY name_normalized ORDER BY created_at ASC, id ASC) AS rn
  FROM exercises
  WHERE owner_id IS NULL AND status = 'ACTIVE' AND name_normalized <> ''
) d
WHERE em.exercise_id = d.id AND d.rn > 1;

-- Copy missing media links to canonical (append positions), then drop dup links
INSERT INTO exercise_media (exercise_id, media_asset_id, position)
SELECT d.canonical_id, em.media_asset_id,
       COALESCE((
         SELECT MAX(position) FROM exercise_media WHERE exercise_id = d.canonical_id
       ), 0) + ROW_NUMBER() OVER (PARTITION BY d.canonical_id ORDER BY em.position, em.media_asset_id)
FROM exercise_media em
JOIN (
  SELECT id,
         FIRST_VALUE(id) OVER (PARTITION BY name_normalized ORDER BY created_at ASC, id ASC) AS canonical_id,
         ROW_NUMBER() OVER (PARTITION BY name_normalized ORDER BY created_at ASC, id ASC) AS rn
  FROM exercises
  WHERE owner_id IS NULL AND status = 'ACTIVE' AND name_normalized <> ''
) d ON em.exercise_id = d.id AND d.rn > 1
WHERE NOT EXISTS (
  SELECT 1 FROM exercise_media x
  WHERE x.exercise_id = d.canonical_id AND x.media_asset_id = em.media_asset_id
);

DELETE FROM exercise_media em
USING (
  SELECT id,
         ROW_NUMBER() OVER (PARTITION BY name_normalized ORDER BY created_at ASC, id ASC) AS rn
  FROM exercises
  WHERE owner_id IS NULL AND status = 'ACTIVE' AND name_normalized <> ''
) d
WHERE em.exercise_id = d.id AND d.rn > 1;

-- Archive duplicate globals
UPDATE exercises e
SET status = 'ARCHIVED',
    name = left(e.name || ' (duplicado)', 150)
FROM (
  SELECT id,
         ROW_NUMBER() OVER (PARTITION BY name_normalized ORDER BY created_at ASC, id ASC) AS rn
  FROM exercises
  WHERE owner_id IS NULL AND status = 'ACTIVE' AND name_normalized <> ''
) d
WHERE e.id = d.id AND d.rn > 1;

-- Prevent recurrence for ACTIVE globals
CREATE UNIQUE INDEX IF NOT EXISTS uq_exercises_global_name_normalized
  ON exercises (name_normalized)
  WHERE owner_id IS NULL AND status = 'ACTIVE' AND name_normalized <> '';
