-- Previously assigned admin/moderator roles were reviewers only. Keep those
-- permissions unless the owner explicitly grants program management.
ALTER TABLE users ADD COLUMN can_manage INTEGER NOT NULL DEFAULT 0 CHECK(can_manage IN(0,1));
ALTER TABLE users ADD COLUMN access_version INTEGER NOT NULL DEFAULT 1 CHECK(access_version>0);

CREATE TRIGGER change_admin_access AFTER INSERT ON operations WHEN NEW.kind='role_change' BEGIN
 SELECT CASE WHEN NEW.actor IS NOT json_extract(NEW.data,'$.owner_id') OR NEW.target=NEW.actor
   THEN RAISE(ABORT,'OWNER_ACCESS_PROTECTED') END;
 SELECT CASE WHEN json_extract(NEW.data,'$.access') NOT IN('member','moderator','admin')
   THEN RAISE(ABORT,'ACCESS_INVALID') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.target AND access_version=json_extract(NEW.data,'$.expected_version'))
   THEN RAISE(ABORT,'ACCESS_CHANGED') END;
 UPDATE users SET role=json_extract(NEW.data,'$.access'),
   can_manage=CASE WHEN json_extract(NEW.data,'$.access')='admin' THEN 1 ELSE 0 END,
   access_version=access_version+1 WHERE id=NEW.target;
END;
