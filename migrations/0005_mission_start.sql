ALTER TABLE missions ADD COLUMN started_at TEXT;

-- Recover launch dates from the seed migration and the owner's creation log.
UPDATE missions SET started_at = COALESCE(
  CASE WHEN id IN ('trend','edit','lifehack','teacher-tiktok','teacher-telegram') THEN
    (SELECT strftime('%Y-%m-%dT%H:%M:%fZ', applied_at) FROM d1_migrations WHERE name='0002_missions.sql')
  END,
  (SELECT min(created_at) FROM operations WHERE kind='mission_update' AND ref=missions.id),
  (SELECT min(published_at) FROM submissions WHERE mission_id=missions.id),
  strftime('%Y-%m-%dT%H:%M:%fZ','now')
);

CREATE TRIGGER start_new_mission AFTER INSERT ON missions
WHEN NEW.active=1 AND NEW.started_at IS NULL BEGIN
  UPDATE missions SET started_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=NEW.id;
END;
CREATE TRIGGER start_draft_mission AFTER UPDATE OF active ON missions
WHEN NEW.active=1 AND NEW.started_at IS NULL BEGIN
  UPDATE missions SET started_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=NEW.id;
END;

CREATE TRIGGER check_submission_mission BEFORE INSERT ON submissions BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM missions WHERE id=NEW.mission_id AND active=1 AND version=NEW.mission_version
  ) THEN RAISE(ABORT,'MISSION_CHANGED') END;
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM missions WHERE id=NEW.mission_id AND julianday(NEW.published_at)>=julianday(started_at)
  ) THEN RAISE(ABORT,'BEFORE_MISSION_START') END;
END;

-- Historical links may contain leading zeroes. Preserve their records and rewards.
CREATE INDEX legacy_video_number ON submissions(ltrim(substr(video_key,8),'0'))
WHERE video_key GLOB 'tiktok:0*';
CREATE TRIGGER check_legacy_video BEFORE INSERT ON submissions
WHEN NEW.video_key LIKE 'tiktok:%' AND EXISTS (
  SELECT 1 FROM submissions WHERE video_key GLOB 'tiktok:0*'
    AND ltrim(substr(video_key,8),'0')=ltrim(substr(NEW.video_key,8),'0')
) BEGIN
  SELECT RAISE(ABORT,'duplicate_video_key');
END;
