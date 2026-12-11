ALTER TABLE missions ADD COLUMN deadline TEXT;
ALTER TABLE missions ADD COLUMN archived_at TEXT;
ALTER TABLE products ADD COLUMN kind TEXT NOT NULL DEFAULT 'certificate' CHECK(kind IN('certificate','tech','merch','foxies','promo','other'));
UPDATE products SET kind=category;
CREATE TABLE catalog_images(id TEXT PRIMARY KEY, actor TEXT NOT NULL REFERENCES users(id),track TEXT NOT NULL CHECK(track IN('student','parent')),mime TEXT NOT NULL,bytes BLOB NOT NULL CHECK(length(bytes)<=1048576),created_at TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now')));
ALTER TABLE products ADD COLUMN image_id TEXT REFERENCES catalog_images(id);
CREATE TRIGGER mission_closing_guard BEFORE INSERT ON submissions BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM missions WHERE id=NEW.mission_id AND archived_at IS NULL AND (deadline IS NULL OR deadline>=NEW.created_at)) THEN RAISE(ABORT,'MISSION_CLOSED') END;
END;
CREATE TRIGGER archive_mission AFTER INSERT ON operations WHEN NEW.kind IN('mission_archive','parent_mission_archive') BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM missions WHERE id=NEW.ref AND track=NEW.track AND archived_at IS NULL AND version=json_extract(NEW.data,'$.version')) THEN RAISE(ABORT,'MISSION_CHANGED') END;
 UPDATE missions SET archived_at=NEW.created_at,active=0,version=version+1 WHERE id=NEW.ref;
END;
UPDATE parent_settings SET data=json_set(data,'$.wheel_enabled',json('false'),'$.free_spins_per_video',0);
CREATE TRIGGER no_parent_wheel BEFORE INSERT ON operations WHEN NEW.kind='parent_spin' BEGIN SELECT RAISE(ABORT,'PARENT_WHEEL_DISABLED'); END;
ALTER TABLE notifications ADD COLUMN event TEXT NOT NULL DEFAULT '';
ALTER TABLE notifications ADD COLUMN track TEXT NOT NULL DEFAULT 'student';
ALTER TABLE notifications ADD COLUMN op_id TEXT;
CREATE INDEX notifications_operation ON notifications(op_id);
CREATE TABLE notification_templates(track TEXT NOT NULL CHECK(track IN('student','parent')),event TEXT NOT NULL,body TEXT NOT NULL DEFAULT '',version INTEGER NOT NULL DEFAULT 1,PRIMARY KEY(track,event));

DROP TRIGGER award_approve;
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
  INSERT INTO notifications(user_id,event,track,op_id,text)
    SELECT NEW.target,'approved','student',NEW.id,'Спасибо за участие! Ролик «'||mission_title||'» принят. Подведём итоги по просмотрам и пополним твою копилку не раньше '||
      strftime('%d.%m.%Y в %H:%M', payout_due_at,'+3 hours')||' МСК.'
    FROM submissions WHERE id=NEW.ref;
END;

DROP TRIGGER award_reject;
CREATE TRIGGER award_reject AFTER INSERT ON operations WHEN NEW.kind='reject' BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM submissions WHERE id=NEW.ref AND user_id=NEW.target AND status='pending'
  ) THEN RAISE(ABORT,'ALREADY_REVIEWED') END;
  UPDATE submissions SET status='rejected',reason=json_extract(NEW.data,'$.reason'),reviewed_by=NEW.actor WHERE id=NEW.ref;
  INSERT INTO notifications(user_id,event,track,op_id,text)
    SELECT NEW.target,'rejected','student',NEW.id,'Ролик «'||mission_title||'» пока не подошёл. Подсказка: '||reason||
      '. За этот ролик баллы не добавлены. Ещё на проверке: '||(
        SELECT count(*) FROM submissions WHERE user_id=NEW.target AND status IN ('approved','pending') AND views IS NULL
      )||'.'
    FROM submissions WHERE id=NEW.ref;
END;

DROP TRIGGER award_views;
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

  INSERT INTO notifications(user_id,event,track,op_id,text)
    SELECT NEW.target,'points','student',NEW.id,'Готовы итоги ролика «'||mission_title||'»! Просмотров: '||views||
      '. В твою копилку: +'||(base*(1-base_paid)+views_bonus)||'. '||
      CASE WHEN base_paid=0 AND spins_on_payout>0 THEN 'Бесплатных вращений: '||spins_on_payout||'. ' ELSE '' END||
      'Роликов ещё на проверке: '||(
        SELECT count(*) FROM submissions WHERE user_id=NEW.target AND status IN ('approved','pending') AND views IS NULL
      )||'.'
    FROM submissions WHERE id=NEW.ref;
  INSERT INTO notifications(user_id,event,track,op_id,text) SELECT user_id,'referral','student',NEW.id,'Друг по твоему приглашению поучаствовал в миссии! В копилке ещё '||amount||' баллов.' FROM ledger WHERE op_id=NEW.id AND user_id!=NEW.target AND currency='points' AND amount>0;
  UPDATE submissions SET base_paid=1 WHERE id=NEW.ref;
END;

DROP TRIGGER parent_approve;
CREATE TRIGGER parent_approve AFTER INSERT ON operations WHEN NEW.kind='parent_approve' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM submissions WHERE id=NEW.ref AND user_id=NEW.target AND track='parent' AND status='pending') THEN RAISE(ABORT,'ALREADY_REVIEWED') END;
 UPDATE submissions SET status='approved',reviewed_by=NEW.actor,settled_by=NEW.actor,base_paid=1,views=0,views_bonus=0 WHERE id=NEW.ref;
 UPDATE parent_wallets SET points=points+(SELECT base FROM submissions WHERE id=NEW.ref),accepted=accepted+1,free_spins=free_spins+COALESCE(json_extract(NEW.data,'$.free_spins'),0) WHERE user_id=NEW.target;
 INSERT INTO ledger(user_id,op_id,currency,amount,label,track) SELECT NEW.target,NEW.id,'points',base,'Участие в миссии: '||mission_title,'parent' FROM submissions WHERE id=NEW.ref;
 INSERT INTO ledger(user_id,op_id,currency,amount,label,track) SELECT NEW.target,NEW.id,'free_spins',json_extract(NEW.data,'$.free_spins'),'За участие в миссии','parent' WHERE json_extract(NEW.data,'$.free_spins')>0;
 INSERT INTO notifications(user_id,event,track,op_id,text) SELECT NEW.target,'approved','parent',NEW.id,'Спасибо за участие в миссии «'||mission_title||'»! В Вашей копилке ещё '||base||' баллов. Выбирайте новые активности и подарки в маркете.' FROM submissions WHERE id=NEW.ref;
END;

DROP TRIGGER parent_reject;
CREATE TRIGGER parent_reject AFTER INSERT ON operations WHEN NEW.kind='parent_reject' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM submissions WHERE id=NEW.ref AND user_id=NEW.target AND track='parent' AND status='pending') THEN RAISE(ABORT,'ALREADY_REVIEWED') END;
 UPDATE submissions SET status='rejected',reviewed_by=NEW.actor,reason=json_extract(NEW.data,'$.reason') WHERE id=NEW.ref;
 INSERT INTO notifications(user_id,event,track,op_id,text) SELECT NEW.target,'rejected','parent',NEW.id,'В миссии «'||mission_title||'» нужно кое-что уточнить: '||reason||'. Пожалуйста, учтите подсказку и отправьте решение ещё раз.' FROM submissions WHERE id=NEW.ref;
END;

DROP TRIGGER parent_reach_bonus;
CREATE TRIGGER parent_reach_bonus AFTER INSERT ON operations WHEN NEW.kind='parent_reach_bonus' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM submissions WHERE id=NEW.ref AND user_id=NEW.target AND track='parent' AND status='approved' AND reach_enabled=1 AND reach_settled=0 AND payout_due_at<=NEW.created_at) THEN RAISE(ABORT,'REACH_NOT_DUE_OR_SETTLED') END;
 SELECT CASE WHEN json_type(NEW.data,'$.amount')!='integer' OR json_extract(NEW.data,'$.amount') NOT BETWEEN 0 AND 1000000 OR length(trim(json_extract(NEW.data,'$.evidence')))<5 THEN RAISE(ABORT,'REACH_INVALID') END;
 UPDATE submissions SET reach_settled=1,views_bonus=json_extract(NEW.data,'$.amount'),evidence=json_extract(NEW.data,'$.evidence'),settled_by=NEW.actor WHERE id=NEW.ref;
 UPDATE parent_wallets SET points=points+json_extract(NEW.data,'$.amount') WHERE user_id=NEW.target;
 INSERT INTO ledger(user_id,op_id,currency,amount,label,track) SELECT NEW.target,NEW.id,'points',json_extract(NEW.data,'$.amount'),'Бонус за охваты: '||mission_title,'parent' FROM submissions WHERE id=NEW.ref;
 INSERT INTO notifications(user_id,event,track,op_id,text) SELECT NEW.target,'reach','parent',NEW.id,'Спасибо, что делитесь впечатлениями! Итоги миссии «'||mission_title||'»: бонус за охваты — '||json_extract(NEW.data,'$.amount')||' баллов. Подробности — в Вашем кабинете.' FROM submissions WHERE id=NEW.ref;
END;

DROP TRIGGER parent_redeem;
CREATE TRIGGER parent_redeem AFTER INSERT ON operations WHEN NEW.kind='parent_redeem' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM products p JOIN parent_wallets w ON w.user_id=NEW.target WHERE p.id=NEW.ref AND p.track='parent' AND p.active=1 AND p.stock>0 AND w.points>=p.price AND w.accepted>=p.min_videos AND p.requires_top=0) THEN RAISE(ABORT,'REDEEM_UNAVAILABLE') END;
 SELECT CASE WHEN (SELECT price FROM products WHERE id=NEW.ref)!=json_extract(NEW.data,'$.expected_price') THEN RAISE(ABORT,'PRICE_CHANGED') END;
 INSERT INTO orders(id,user_id,product_id,product_name,price,track) SELECT NEW.id,NEW.target,id,name,price,'parent' FROM products WHERE id=NEW.ref;
 UPDATE parent_wallets SET points=points-(SELECT price FROM orders WHERE id=NEW.id) WHERE user_id=NEW.target;
 UPDATE products SET stock=stock-1 WHERE id=NEW.ref;
 INSERT INTO ledger(user_id,op_id,currency,amount,label,track) SELECT NEW.target,NEW.id,'points',-price,'Обмен: '||product_name,'parent' FROM orders WHERE id=NEW.id;
 INSERT INTO notifications(user_id,event,track,op_id,text) VALUES(NEW.target,'exchange','parent',NEW.id,'Ваш подарок забронирован! Мы свяжемся с Вами в Telegram, чтобы договориться о получении.');
END;

DROP TRIGGER parent_order_update;
CREATE TRIGGER parent_order_update AFTER INSERT ON operations WHEN NEW.kind='parent_order_update' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM orders WHERE id=NEW.ref AND user_id=NEW.target AND status IN('pending','processing')) THEN RAISE(ABORT,'ORDER_CLOSED') END;
 SELECT CASE WHEN json_extract(NEW.data,'$.status') NOT IN('processing','delivered') THEN RAISE(ABORT,'ORDER_STATUS') END;
 UPDATE orders SET status=json_extract(NEW.data,'$.status'),delivery=json_extract(NEW.data,'$.delivery') WHERE id=NEW.ref;
 INSERT INTO notifications(user_id,event,track,op_id,text) VALUES(NEW.target,'delivery','parent',NEW.id,'Есть новости о Вашем подарке! Загляните в раздел «Мои подарки» в кабинете.');
END;

DROP TRIGGER redeem_prize;
CREATE TRIGGER redeem_prize AFTER INSERT ON operations WHEN NEW.kind='redeem' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM products p JOIN users u ON u.id=NEW.target WHERE p.id=NEW.ref AND p.active=1 AND p.stock>0 AND u.points>=p.price AND u.accepted>=p.min_videos AND (p.requires_top=0 OR u.top_at IS NOT NULL)) THEN RAISE(ABORT,'REDEEM_UNAVAILABLE') END;
 INSERT INTO orders(id,user_id,product_id,product_name,price) SELECT NEW.id,NEW.target,id,name,price FROM products WHERE id=NEW.ref;
 UPDATE users SET points=points-(SELECT price FROM orders WHERE id=NEW.id) WHERE id=NEW.target;
 UPDATE products SET stock=stock-1 WHERE id=NEW.ref;
 INSERT INTO ledger(user_id,op_id,currency,amount,label) SELECT NEW.target,NEW.id,'points',-price,'Обмен: '||product_name FROM orders WHERE id=NEW.id;
 INSERT INTO notifications(user_id,event,track,op_id,text) VALUES(NEW.target,'exchange','student',NEW.id,'Обмен оформлен. Администратор подготовит ваш подарок.');
END;

DROP TRIGGER confirm_exchange_price;
CREATE TRIGGER confirm_exchange_price BEFORE INSERT ON operations
WHEN NEW.kind='redeem' AND json_type(NEW.data,'$.expected_price') IS NOT NULL BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM products WHERE id=NEW.ref AND price=json_extract(NEW.data,'$.expected_price')
  ) THEN RAISE(ABORT,'PRICE_CHANGED') END;
END;

DROP TRIGGER update_order_atomically;
CREATE TRIGGER update_order_atomically AFTER INSERT ON operations
WHEN NEW.kind='order_update' AND json_type(NEW.data,'$.delivery')='text' BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM orders WHERE id=NEW.ref AND user_id=NEW.target AND status IN ('pending','processing')
  ) THEN RAISE(ABORT,'ORDER_CLOSED') END;
  SELECT CASE WHEN json_extract(NEW.data,'$.status') NOT IN ('processing','delivered')
    THEN RAISE(ABORT,'ORDER_STATUS') END;
  UPDATE orders SET status=json_extract(NEW.data,'$.status'),delivery=json_extract(NEW.data,'$.delivery') WHERE id=NEW.ref;
  INSERT INTO notifications(user_id,event,track,op_id,text) VALUES(NEW.target,'delivery','student',NEW.id,'Статус вашего обмена обновлён. Откройте личный кабинет.');
END;
INSERT INTO notification_templates(track,event) VALUES('student','approved');
INSERT INTO notification_templates(track,event) VALUES('student','rejected');
INSERT INTO notification_templates(track,event) VALUES('student','points');
INSERT INTO notification_templates(track,event) VALUES('student','reach');
INSERT INTO notification_templates(track,event) VALUES('student','exchange');
INSERT INTO notification_templates(track,event) VALUES('student','delivery');
INSERT INTO notification_templates(track,event) VALUES('student','cancelled');
INSERT INTO notification_templates(track,event) VALUES('student','adjusted');
INSERT INTO notification_templates(track,event) VALUES('parent','approved');
INSERT INTO notification_templates(track,event) VALUES('parent','rejected');
INSERT INTO notification_templates(track,event) VALUES('parent','points');
INSERT INTO notification_templates(track,event) VALUES('parent','reach');
INSERT INTO notification_templates(track,event) VALUES('parent','exchange');
INSERT INTO notification_templates(track,event) VALUES('parent','delivery');
INSERT INTO notification_templates(track,event) VALUES('parent','cancelled');
INSERT INTO notification_templates(track,event) VALUES('parent','adjusted');
INSERT INTO notification_templates(track,event) VALUES('student','referral');
CREATE TRIGGER render_notification AFTER INSERT ON notifications WHEN NEW.event!='' AND EXISTS(SELECT 1 FROM notification_templates WHERE track=NEW.track AND event=NEW.event AND body!='') BEGIN
 UPDATE notifications SET text=substr(replace(replace(replace(replace(replace(replace((SELECT body FROM notification_templates WHERE track=NEW.track AND event=NEW.event),'{details}',NEW.text),'{mission}',COALESCE((SELECT mission_title FROM submissions WHERE id=(SELECT ref FROM operations WHERE id=NEW.op_id)),'')),'{points}',COALESCE((SELECT json_extract(data,'$.amount') FROM operations WHERE id=NEW.op_id),(SELECT sum(amount) FROM ledger WHERE op_id=NEW.op_id AND user_id=NEW.user_id AND currency='points'),CASE WHEN NEW.event='cancelled' THEN (SELECT price FROM orders WHERE id=(SELECT ref FROM operations WHERE id=NEW.op_id)) END,0)),'{reason}',COALESCE((SELECT json_extract(data,'$.reason') FROM operations WHERE id=NEW.op_id),'')),'{gift}',COALESCE((SELECT product_name FROM orders WHERE id=(SELECT ref FROM operations WHERE id=NEW.op_id) OR id=NEW.op_id LIMIT 1),'')),'{delivery}',COALESCE((SELECT json_extract(data,'$.delivery') FROM operations WHERE id=NEW.op_id),'')),1,4000) WHERE id=NEW.id;
END;
CREATE TRIGGER save_notification_template AFTER INSERT ON operations WHEN NEW.kind IN('template_update','parent_template_update') BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM notification_templates WHERE track=NEW.track AND event=NEW.ref AND version=json_extract(NEW.data,'$.version')) THEN RAISE(ABORT,'TEMPLATE_CHANGED') END;
 UPDATE notification_templates SET body=json_extract(NEW.data,'$.body'),version=version+1 WHERE track=NEW.track AND event=NEW.ref;
END;
CREATE TRIGGER queue_broadcast AFTER INSERT ON operations WHEN NEW.kind IN('broadcast','parent_broadcast') BEGIN
 SELECT CASE WHEN json_extract(NEW.data,'$.audience') NOT IN('student','parent','all') THEN RAISE(ABORT,'TRACK_CHANGED') END;
 INSERT INTO notifications(user_id,text,event,track,op_id) SELECT id,json_extract(NEW.data,'$.text'),'broadcast',track,NEW.id FROM users WHERE json_extract(NEW.data,'$.audience')='all' OR (track_chosen=1 AND track=json_extract(NEW.data,'$.audience'));
END;
CREATE TRIGGER notify_balance_change AFTER INSERT ON operations WHEN NEW.kind IN('adjust','parent_adjust') BEGIN
 INSERT INTO notifications(user_id,event,track,op_id,text) VALUES(NEW.target,'adjusted',NEW.track,NEW.id,'В копилке изменения: '||json_extract(NEW.data,'$.amount')||CASE WHEN json_extract(NEW.data,'$.currency')='points' THEN ' баллов. Причина: ' ELSE ' бесплатных попыток. Причина: ' END||json_extract(NEW.data,'$.reason')||'. Подробности — в кабинете.');
END;
CREATE TRIGGER notify_cancelled_exchange AFTER INSERT ON operations WHEN NEW.kind IN('cancel_order','parent_cancel_order') BEGIN
 INSERT INTO notifications(user_id,event,track,op_id,text) VALUES(NEW.target,'cancelled',NEW.track,NEW.id,'Обмен отменён, баллы вернулись в копилку. Подробности — в кабинете.');
END;

CREATE TRIGGER no_parent_attempts BEFORE INSERT ON operations WHEN NEW.kind='parent_adjust' AND json_extract(NEW.data,'$.currency')!='points' BEGIN SELECT RAISE(ABORT,'PARENT_WHEEL_DISABLED'); END;
