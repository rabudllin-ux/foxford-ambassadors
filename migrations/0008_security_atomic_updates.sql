-- Perform status checks and side effects within the same atomic operation.
-- Guards preserve compatibility during rollout/rollback of the older Worker,
-- whose log-only operations did not contain these payload fields.
CREATE TRIGGER update_order_atomically AFTER INSERT ON operations
WHEN NEW.kind='order_update' AND json_type(NEW.data,'$.delivery')='text' BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM orders WHERE id=NEW.ref AND user_id=NEW.target AND status IN ('pending','processing')
  ) THEN RAISE(ABORT,'ORDER_CLOSED') END;
  SELECT CASE WHEN json_extract(NEW.data,'$.status') NOT IN ('processing','delivered')
    THEN RAISE(ABORT,'ORDER_STATUS') END;
  UPDATE orders SET status=json_extract(NEW.data,'$.status'),delivery=json_extract(NEW.data,'$.delivery') WHERE id=NEW.ref;
  INSERT INTO notifications(user_id,text) VALUES(NEW.target,'Статус вашего обмена обновлён. Откройте личный кабинет.');
END;

CREATE TRIGGER cancel_reset_atomically AFTER INSERT ON operations
WHEN NEW.kind='reset_cancel' AND json_extract(NEW.data,'$.atomic')=1 BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM reset_events WHERE id=NEW.ref AND status='scheduled'
  ) THEN RAISE(ABORT,'RESET_CLOSED') END;
  UPDATE reset_events SET status='cancelled' WHERE id=NEW.ref;
  INSERT INTO notifications(user_id,text) SELECT id,'Запланированное обнуление баллов отменено. Баланс сохранён.' FROM users;
END;

CREATE TRIGGER update_settings_atomically AFTER INSERT ON operations
WHEN NEW.kind='settings_update' AND json_type(NEW.data,'$.expected_version') IS NOT NULL BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM settings WHERE id=1 AND version=json_extract(NEW.data,'$.expected_version')
  ) THEN RAISE(ABORT,'SETTINGS_CHANGED') END;
  UPDATE settings SET data=json_patch(data,json_extract(NEW.data,'$.config')),version=version+1 WHERE id=1;
  UPDATE users SET top_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE top_at IS NULL
    AND accepted>=json_extract(NEW.data,'$.config.top_videos')
    AND views>=json_extract(NEW.data,'$.config.top_views');
END;

-- Prevent two overlapping cron invocations from sending the same queue item.
ALTER TABLE notifications ADD COLUMN lease_token TEXT;
ALTER TABLE notifications ADD COLUMN lease_until TEXT;
CREATE INDEX notification_queue ON notifications(next_attempt_at) WHERE sent_at IS NULL;
CREATE INDEX ledger_user_history ON ledger(user_id,id DESC);
CREATE INDEX order_user_history ON orders(user_id,created_at DESC);
