CREATE TRIGGER confirm_exchange_price BEFORE INSERT ON operations
WHEN NEW.kind='redeem' AND json_type(NEW.data,'$.expected_price') IS NOT NULL BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM products WHERE id=NEW.ref AND price=json_extract(NEW.data,'$.expected_price')
  ) THEN RAISE(ABORT,'PRICE_CHANGED') END;
END;
