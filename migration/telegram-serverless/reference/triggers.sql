-- Install only after reference seed/history import. Requires runtime compatibility tests.
CREATE TRIGGER submission_limit BEFORE INSERT ON submissions BEGIN
 SELECT CASE WHEN (SELECT count(*) FROM submissions WHERE user_id=NEW.user_id AND week=NEW.week)>=(SELECT json_extract(data,'$.weekly_limit') FROM settings WHERE id=1) THEN RAISE(ABORT,'WEEKLY_LIMIT') END;
END;

CREATE TRIGGER top_status AFTER UPDATE OF accepted,views ON users WHEN NEW.top_at IS NULL BEGIN
 UPDATE users SET top_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=NEW.id AND accepted>=(SELECT json_extract(data,'$.top_videos') FROM settings WHERE id=1) AND views>=(SELECT json_extract(data,'$.top_views') FROM settings WHERE id=1);
END;

CREATE TRIGGER redeem_prize AFTER INSERT ON operations WHEN NEW.kind='redeem' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM products p JOIN users u ON u.id=NEW.target WHERE p.id=NEW.ref AND p.active=1 AND p.stock>0 AND u.points>=p.price AND u.accepted>=p.min_videos AND (p.requires_top=0 OR u.top_at IS NOT NULL)) THEN RAISE(ABORT,'REDEEM_UNAVAILABLE') END;
 INSERT INTO orders(id,user_id,product_id,product_name,price) SELECT NEW.id,NEW.target,id,name,price FROM products WHERE id=NEW.ref;
 UPDATE users SET points=points-(SELECT price FROM orders WHERE id=NEW.id) WHERE id=NEW.target;
 UPDATE products SET stock=stock-1 WHERE id=NEW.ref;
 INSERT INTO ledger(user_id,op_id,currency,amount,label) SELECT NEW.target,NEW.id,'points',-price,'Обмен: '||product_name FROM orders WHERE id=NEW.id;
 INSERT INTO notifications(user_id,text) VALUES(NEW.target,'Обмен оформлен. Администратор подготовит ваш подарок.');
END;

CREATE TRIGGER cancel_order AFTER INSERT ON operations WHEN NEW.kind='cancel_order' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM orders WHERE id=NEW.ref AND user_id=NEW.target AND status IN('pending','processing')) THEN RAISE(ABORT,'ORDER_CLOSED') END;
 UPDATE orders SET status='cancelled' WHERE id=NEW.ref;
 UPDATE users SET points=points+(SELECT price FROM orders WHERE id=NEW.ref) WHERE id=NEW.target;
 UPDATE products SET stock=stock+1 WHERE id=(SELECT product_id FROM orders WHERE id=NEW.ref);
 INSERT INTO ledger(user_id,op_id,currency,amount,label) SELECT NEW.target,NEW.id,'points',price,'Возврат за отменённый обмен' FROM orders WHERE id=NEW.ref;
END;

CREATE TRIGGER reset_points AFTER INSERT ON operations WHEN NEW.kind='reset' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM reset_events WHERE id=NEW.ref AND status='scheduled' AND due_at<=NEW.created_at) THEN RAISE(ABORT,'RESET_NOT_DUE') END;
 INSERT INTO ledger(user_id,op_id,currency,amount,label) SELECT id,NEW.id,'points',-points,'Обнуление по объявленному расписанию' FROM users WHERE points>0;
 UPDATE users SET points=0;
 UPDATE products SET stock=stock+COALESCE((SELECT CAST(value AS INTEGER) FROM json_each((SELECT restock FROM reset_events WHERE id=NEW.ref)) WHERE key=products.id),0);
 UPDATE reset_events SET status='completed' WHERE id=NEW.ref;
 INSERT INTO notifications(user_id,text) SELECT id,'Обнуление баллов завершено. Статус и прогресс сохранены. Каталог техники обновлён.' FROM users;
END;

CREATE TRIGGER inventory_version AFTER UPDATE OF stock ON products WHEN NEW.version=OLD.version BEGIN
 UPDATE products SET version=version+1 WHERE id=NEW.id;
END;

CREATE TRIGGER wheel_spin AFTER INSERT ON operations WHEN NEW.kind='spin' BEGIN
 SELECT CASE WHEN (SELECT json_extract(data,'$.wheel_enabled') FROM settings WHERE id=1)!=1 OR (SELECT version FROM settings WHERE id=1)!=json_extract(NEW.data,'$.version') THEN RAISE(ABORT,'WHEEL_CHANGED') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.target AND ((json_extract(NEW.data,'$.free')=1 AND free_spins>0) OR (json_extract(NEW.data,'$.free')=0 AND points>=json_extract(NEW.data,'$.cost')))) THEN RAISE(ABORT,'SPIN_BALANCE') END;
 UPDATE users SET free_spins=free_spins-CASE WHEN json_extract(NEW.data,'$.free')=1 THEN 1 ELSE 0 END,points=points-CASE WHEN json_extract(NEW.data,'$.free')=0 THEN json_extract(NEW.data,'$.cost') ELSE 0 END+json_extract(NEW.data,'$.points') WHERE id=NEW.target;
 INSERT INTO ledger(user_id,op_id,currency,amount,label) VALUES(NEW.target,NEW.id,CASE WHEN json_extract(NEW.data,'$.free')=1 THEN 'free_spins' ELSE 'points' END,-CASE WHEN json_extract(NEW.data,'$.free')=1 THEN 1 ELSE json_extract(NEW.data,'$.cost') END,'Вращение колеса');
 INSERT INTO ledger(user_id,op_id,currency,amount,label) VALUES(NEW.target,NEW.id,'points',json_extract(NEW.data,'$.points'),'Приз колеса');
END;

CREATE TRIGGER adjust_balance AFTER INSERT ON operations WHEN NEW.kind='adjust' BEGIN
 SELECT CASE WHEN json_extract(NEW.data,'$.currency') NOT IN('points','bonuses','free_spins') THEN RAISE(ABORT,'CURRENCY') END;
 UPDATE users SET points=points+CASE WHEN json_extract(NEW.data,'$.currency') IN('points','bonuses') THEN json_extract(NEW.data,'$.amount') ELSE 0 END, free_spins=free_spins+CASE WHEN json_extract(NEW.data,'$.currency')='free_spins' THEN json_extract(NEW.data,'$.amount') ELSE 0 END WHERE id=NEW.target;
 INSERT INTO ledger(user_id,op_id,currency,amount,label) VALUES(NEW.target,NEW.id,CASE WHEN json_extract(NEW.data,'$.currency')='bonuses' THEN 'points' ELSE json_extract(NEW.data,'$.currency') END,json_extract(NEW.data,'$.amount'),json_extract(NEW.data,'$.reason'));
END;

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

CREATE TRIGGER check_legacy_video BEFORE INSERT ON submissions
WHEN NEW.video_key LIKE 'tiktok:%' AND EXISTS (
  SELECT 1 FROM submissions WHERE video_key GLOB 'tiktok:0*'
    AND ltrim(substr(video_key,8),'0')=ltrim(substr(NEW.video_key,8),'0')
) BEGIN
  SELECT RAISE(ABORT,'duplicate_video_key');
END;

CREATE TRIGGER award_approve AFTER INSERT ON operations WHEN NEW.kind='approve' BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM submissions WHERE id=NEW.ref AND user_id=NEW.target AND status='pending'
  ) THEN RAISE(ABORT,'ALREADY_REVIEWED') END;

  UPDATE submissions SET status='approved', reviewed_by=NEW.actor,
    spins_on_payout=json_extract(NEW.data,'$.free_spins'),
    referral_on_payout=CASE
      WHEN json_extract(NEW.data,'$.referral_enabled')=1 AND EXISTS (
        SELECT 1 FROM users WHERE id=NEW.target AND inviter IS NOT NULL AND accepted=0
      ) THEN json_extract(NEW.data,'$.referral_bonus') END
  WHERE id=NEW.ref;
  UPDATE users SET accepted=accepted+1 WHERE id=NEW.target;
  INSERT INTO notifications(user_id,text)
    SELECT NEW.target,'Принят ролик «'||mission_title||'». Баллы начислим после проверки просмотров, не раньше '||
      strftime('%d.%m.%Y в %H:%M', payout_due_at,'+3 hours')||' МСК.'
    FROM submissions WHERE id=NEW.ref;
END;

CREATE TRIGGER award_reject AFTER INSERT ON operations WHEN NEW.kind='reject' BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM submissions WHERE id=NEW.ref AND user_id=NEW.target AND status='pending'
  ) THEN RAISE(ABORT,'ALREADY_REVIEWED') END;
  UPDATE submissions SET status='rejected',reason=json_extract(NEW.data,'$.reason'),reviewed_by=NEW.actor WHERE id=NEW.ref;
  INSERT INTO notifications(user_id,text)
    SELECT NEW.target,'Ролик «'||mission_title||'» отклонён. Причина: '||reason||
      '. Баллов начислено: 0. Роликов ещё на проверке: '||(
        SELECT count(*) FROM submissions WHERE user_id=NEW.target AND status IN ('approved','pending') AND views IS NULL
      )||'.'
    FROM submissions WHERE id=NEW.ref;
END;

CREATE TRIGGER award_views AFTER INSERT ON operations WHEN NEW.kind='views' BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM submissions WHERE id=NEW.ref AND user_id=NEW.target
      AND status='approved' AND views IS NULL AND payout_due_at<=NEW.created_at
  ) THEN RAISE(ABORT,'VIEWS_NOT_DUE_OR_SETTLED') END;
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM submissions WHERE id=NEW.ref AND
      julianday(json_extract(NEW.data,'$.sampled_at')) BETWEEN julianday(published_at) AND julianday(due_at)
  ) THEN RAISE(ABORT,'VIEWS_EVIDENCE_WINDOW') END;

  UPDATE submissions SET views=json_extract(NEW.data,'$.views'),
    views_bonus=CASE WHEN json_extract(NEW.data,'$.views')>=5000 THEN bonus3
                     WHEN json_extract(NEW.data,'$.views')>=2000 THEN bonus2
                     WHEN json_extract(NEW.data,'$.views')>=500 THEN bonus1 ELSE 0 END,
    evidence=json_extract(NEW.data,'$.evidence'), sampled_at=json_extract(NEW.data,'$.sampled_at'), settled_by=NEW.actor
  WHERE id=NEW.ref;

  INSERT INTO ledger(user_id,op_id,currency,amount,label)
    SELECT user_id,NEW.id,'points',base,'Ролик принят' FROM submissions WHERE id=NEW.ref AND base_paid=0;
  INSERT INTO ledger(user_id,op_id,currency,amount,label)
    SELECT user_id,NEW.id,'points',views_bonus,'Бонус за просмотры' FROM submissions WHERE id=NEW.ref;
  INSERT INTO ledger(user_id,op_id,currency,amount,label)
    SELECT user_id,NEW.id,'free_spins',spins_on_payout,'За принятый ролик' FROM submissions
    WHERE id=NEW.ref AND base_paid=0 AND spins_on_payout>0;
  UPDATE users SET (points,free_spins,views)=(
    SELECT users.points+base*(1-base_paid)+views_bonus,
           users.free_spins+spins_on_payout*(1-base_paid), users.views+s.views
    FROM submissions s WHERE s.id=NEW.ref
  ) WHERE id=NEW.target;

  INSERT INTO referrals(friend,inviter,op_id)
    SELECT u.id,u.inviter,NEW.id FROM submissions s JOIN users u ON u.id=s.user_id
    WHERE s.id=NEW.ref AND s.base_paid=0 AND s.referral_on_payout IS NOT NULL;
  INSERT INTO ledger(user_id,op_id,currency,amount,label)
    SELECT r.inviter,NEW.id,'points',s.referral_on_payout,'Приглашённый друг принят'
    FROM submissions s JOIN referrals r ON r.friend=s.user_id WHERE s.id=NEW.ref AND r.op_id=NEW.id;
  UPDATE users SET points=points+(SELECT referral_on_payout FROM submissions WHERE id=NEW.ref)
    WHERE id=(SELECT inviter FROM referrals WHERE friend=NEW.target AND op_id=NEW.id);

  INSERT INTO notifications(user_id,text)
    SELECT NEW.target,'Проверка ролика «'||mission_title||'» завершена. Просмотров: '||views||
      '. Начислено баллов: '||(base*(1-base_paid)+views_bonus)||'. '||
      CASE WHEN base_paid=0 AND spins_on_payout>0 THEN 'Бесплатных вращений: '||spins_on_payout||'. ' ELSE '' END||
      'Роликов ещё на проверке: '||(
        SELECT count(*) FROM submissions WHERE user_id=NEW.target AND status IN ('approved','pending') AND views IS NULL
      )||'.'
    FROM submissions WHERE id=NEW.ref;
  UPDATE submissions SET base_paid=1 WHERE id=NEW.ref;
END;

CREATE TRIGGER confirm_exchange_price BEFORE INSERT ON operations
WHEN NEW.kind='redeem' AND json_type(NEW.data,'$.expected_price') IS NOT NULL BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM products WHERE id=NEW.ref AND price=json_extract(NEW.data,'$.expected_price')
  ) THEN RAISE(ABORT,'PRICE_CHANGED') END;
END;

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
