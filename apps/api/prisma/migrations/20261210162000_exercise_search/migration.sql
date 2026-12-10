CREATE EXTENSION IF NOT EXISTS unaccent;

ALTER TABLE exercises ADD COLUMN search_text TEXT NOT NULL DEFAULT '';

CREATE FUNCTION refresh_exercise_search_text() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.search_text := lower(unaccent(NEW.name || E'\n' || coalesce(NEW.instructions, '')));
  RETURN NEW;
END;
$$;

CREATE TRIGGER exercises_refresh_search_text
BEFORE INSERT OR UPDATE OF name, instructions ON exercises
FOR EACH ROW EXECUTE FUNCTION refresh_exercise_search_text();

UPDATE exercises SET name = name;
