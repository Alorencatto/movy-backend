-- Immutable wrapper so we can index on unaccent(name)
CREATE OR REPLACE FUNCTION movy_normalize_exercise_name(input text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
STRICT
AS $$
  SELECT lower(public.unaccent('public.unaccent'::regdictionary, trim(input)));
$$;

-- Merge ACTIVE global exercises that share the same normalized name,
-- keeping the oldest row as canonical.

DO $$
DECLARE
  dup RECORD;
  keeper_id UUID;
  loser_id UUID;
BEGIN
  FOR dup IN
    SELECT movy_normalize_exercise_name(name) AS norm_name,
           array_agg(id ORDER BY created_at ASC, id ASC) AS ids
    FROM exercises
    WHERE owner_id IS NULL
      AND status = 'ACTIVE'
    GROUP BY movy_normalize_exercise_name(name)
    HAVING count(*) > 1
  LOOP
    keeper_id := dup.ids[1];

    FOREACH loser_id IN ARRAY dup.ids[2:]
    LOOP
      DELETE FROM workout_exercises we
      WHERE we.exercise_id = loser_id
        AND EXISTS (
          SELECT 1
          FROM workout_exercises keep
          WHERE keep.workout_id = we.workout_id
            AND keep.exercise_id = keeper_id
            AND keep.position = we.position
        );

      UPDATE workout_exercises
      SET exercise_id = keeper_id
      WHERE exercise_id = loser_id;

      UPDATE session_exercises
      SET exercise_id = keeper_id
      WHERE exercise_id = loser_id;

      INSERT INTO exercise_muscles (exercise_id, muscle_id, role)
      SELECT keeper_id, muscle_id, role
      FROM exercise_muscles
      WHERE exercise_id = loser_id
      ON CONFLICT (exercise_id, muscle_id) DO NOTHING;

      DELETE FROM exercise_muscles WHERE exercise_id = loser_id;

      INSERT INTO exercise_media (exercise_id, media_asset_id, position)
      SELECT
        keeper_id,
        src.media_asset_id,
        COALESCE(max_pos.max_position, -1) + src.rn
      FROM (
        SELECT
          em.media_asset_id,
          ROW_NUMBER() OVER (ORDER BY em.position, em.media_asset_id) AS rn
        FROM exercise_media em
        WHERE em.exercise_id = loser_id
          AND NOT EXISTS (
            SELECT 1
            FROM exercise_media existing
            WHERE existing.exercise_id = keeper_id
              AND existing.media_asset_id = em.media_asset_id
          )
      ) src
      CROSS JOIN LATERAL (
        SELECT MAX(position) AS max_position
        FROM exercise_media
        WHERE exercise_id = keeper_id
      ) max_pos;

      DELETE FROM exercise_media WHERE exercise_id = loser_id;

      UPDATE exercises
      SET status = 'ARCHIVED',
          updated_at = NOW()
      WHERE id = loser_id;
    END LOOP;
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_exercises_global_active_name_norm
ON exercises (movy_normalize_exercise_name(name))
WHERE owner_id IS NULL AND status = 'ACTIVE';
