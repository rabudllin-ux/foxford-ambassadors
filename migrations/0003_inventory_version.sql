-- Stock changes also invalidate an administrator's stale edit form.
CREATE TRIGGER inventory_version AFTER UPDATE OF stock ON products WHEN NEW.version=OLD.version BEGIN
 UPDATE products SET version=version+1 WHERE id=NEW.id;
END;
