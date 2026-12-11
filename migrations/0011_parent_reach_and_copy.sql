-- Optional, manually reviewed reach bonus; existing missions remain unchanged.
ALTER TABLE missions ADD COLUMN reach_enabled INTEGER NOT NULL DEFAULT 0 CHECK(reach_enabled IN(0,1));
ALTER TABLE missions ADD COLUMN reach_terms TEXT NOT NULL DEFAULT '';
ALTER TABLE submissions ADD COLUMN reach_enabled INTEGER NOT NULL DEFAULT 0 CHECK(reach_enabled IN(0,1));
ALTER TABLE submissions ADD COLUMN reach_terms TEXT NOT NULL DEFAULT '';
ALTER TABLE submissions ADD COLUMN reach_settled INTEGER NOT NULL DEFAULT 0 CHECK(reach_settled IN(0,1));
CREATE TRIGGER snapshot_parent_reach AFTER INSERT ON submissions WHEN NEW.track='parent' BEGIN
 UPDATE submissions SET reach_enabled=(SELECT reach_enabled FROM missions WHERE id=NEW.mission_id),reach_terms=(SELECT reach_terms FROM missions WHERE id=NEW.mission_id) WHERE id=NEW.id;
END;
CREATE TRIGGER parent_reach_bonus AFTER INSERT ON operations WHEN NEW.kind='parent_reach_bonus' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM submissions WHERE id=NEW.ref AND user_id=NEW.target AND track='parent' AND status='approved' AND reach_enabled=1 AND reach_settled=0 AND payout_due_at<=NEW.created_at) THEN RAISE(ABORT,'REACH_NOT_DUE_OR_SETTLED') END;
 SELECT CASE WHEN json_type(NEW.data,'$.amount')!='integer' OR json_extract(NEW.data,'$.amount') NOT BETWEEN 0 AND 1000000 OR length(trim(json_extract(NEW.data,'$.evidence')))<5 THEN RAISE(ABORT,'REACH_INVALID') END;
 UPDATE submissions SET reach_settled=1,views_bonus=json_extract(NEW.data,'$.amount'),evidence=json_extract(NEW.data,'$.evidence'),settled_by=NEW.actor WHERE id=NEW.ref;
 UPDATE parent_wallets SET points=points+json_extract(NEW.data,'$.amount') WHERE user_id=NEW.target;
 INSERT INTO ledger(user_id,op_id,currency,amount,label,track) SELECT NEW.target,NEW.id,'points',json_extract(NEW.data,'$.amount'),'Бонус за охваты: '||mission_title,'parent' FROM submissions WHERE id=NEW.ref;
 INSERT INTO notifications(user_id,text) SELECT NEW.target,'Спасибо, что делитесь впечатлениями! Итоги миссии «'||mission_title||'»: бонус за охваты — '||json_extract(NEW.data,'$.amount')||' баллов. Подробности — в Вашем кабинете.' FROM submissions WHERE id=NEW.ref;
END;

DROP TRIGGER parent_approve;
CREATE TRIGGER parent_approve AFTER INSERT ON operations WHEN NEW.kind='parent_approve' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM submissions WHERE id=NEW.ref AND user_id=NEW.target AND track='parent' AND status='pending') THEN RAISE(ABORT,'ALREADY_REVIEWED') END;
 UPDATE submissions SET status='approved',reviewed_by=NEW.actor,settled_by=NEW.actor,base_paid=1,views=0,views_bonus=0 WHERE id=NEW.ref;
 UPDATE parent_wallets SET points=points+(SELECT base FROM submissions WHERE id=NEW.ref),accepted=accepted+1,free_spins=free_spins+COALESCE(json_extract(NEW.data,'$.free_spins'),0) WHERE user_id=NEW.target;
 INSERT INTO ledger(user_id,op_id,currency,amount,label,track) SELECT NEW.target,NEW.id,'points',base,'Участие в миссии: '||mission_title,'parent' FROM submissions WHERE id=NEW.ref;
 INSERT INTO ledger(user_id,op_id,currency,amount,label,track) SELECT NEW.target,NEW.id,'free_spins',json_extract(NEW.data,'$.free_spins'),'За участие в миссии','parent' WHERE json_extract(NEW.data,'$.free_spins')>0;
 INSERT INTO notifications(user_id,text) SELECT NEW.target,'Спасибо за участие в миссии «'||mission_title||'»! В Вашей копилке ещё '||base||' баллов. Выбирайте новые активности и подарки в маркете.' FROM submissions WHERE id=NEW.ref;
END;

DROP TRIGGER parent_reject;
CREATE TRIGGER parent_reject AFTER INSERT ON operations WHEN NEW.kind='parent_reject' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM submissions WHERE id=NEW.ref AND user_id=NEW.target AND track='parent' AND status='pending') THEN RAISE(ABORT,'ALREADY_REVIEWED') END;
 UPDATE submissions SET status='rejected',reviewed_by=NEW.actor,reason=json_extract(NEW.data,'$.reason') WHERE id=NEW.ref;
 INSERT INTO notifications(user_id,text) SELECT NEW.target,'В миссии «'||mission_title||'» нужно кое-что уточнить: '||reason||'. Пожалуйста, учтите подсказку и отправьте решение ещё раз.' FROM submissions WHERE id=NEW.ref;
END;

DROP TRIGGER parent_redeem;
CREATE TRIGGER parent_redeem AFTER INSERT ON operations WHEN NEW.kind='parent_redeem' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM products p JOIN parent_wallets w ON w.user_id=NEW.target WHERE p.id=NEW.ref AND p.track='parent' AND p.active=1 AND p.stock>0 AND w.points>=p.price AND w.accepted>=p.min_videos AND p.requires_top=0) THEN RAISE(ABORT,'REDEEM_UNAVAILABLE') END;
 SELECT CASE WHEN (SELECT price FROM products WHERE id=NEW.ref)!=json_extract(NEW.data,'$.expected_price') THEN RAISE(ABORT,'PRICE_CHANGED') END;
 INSERT INTO orders(id,user_id,product_id,product_name,price,track) SELECT NEW.id,NEW.target,id,name,price,'parent' FROM products WHERE id=NEW.ref;
 UPDATE parent_wallets SET points=points-(SELECT price FROM orders WHERE id=NEW.id) WHERE user_id=NEW.target;
 UPDATE products SET stock=stock-1 WHERE id=NEW.ref;
 INSERT INTO ledger(user_id,op_id,currency,amount,label,track) SELECT NEW.target,NEW.id,'points',-price,'Обмен: '||product_name,'parent' FROM orders WHERE id=NEW.id;
 INSERT INTO notifications(user_id,text) VALUES(NEW.target,'Ваш подарок забронирован! Мы свяжемся с Вами в Telegram, чтобы договориться о получении.');
END;

DROP TRIGGER parent_order_update;
CREATE TRIGGER parent_order_update AFTER INSERT ON operations WHEN NEW.kind='parent_order_update' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM orders WHERE id=NEW.ref AND user_id=NEW.target AND status IN('pending','processing')) THEN RAISE(ABORT,'ORDER_CLOSED') END;
 SELECT CASE WHEN json_extract(NEW.data,'$.status') NOT IN('processing','delivered') THEN RAISE(ABORT,'ORDER_STATUS') END;
 UPDATE orders SET status=json_extract(NEW.data,'$.status'),delivery=json_extract(NEW.data,'$.delivery') WHERE id=NEW.ref;
 INSERT INTO notifications(user_id,text) VALUES(NEW.target,'Есть новости о Вашем подарке! Загляните в раздел «Мои подарки» в кабинете.');
END;

DROP TRIGGER switch_user_track;
CREATE TRIGGER switch_user_track AFTER INSERT ON operations WHEN NEW.kind='track_change' BEGIN
 SELECT CASE WHEN json_extract(NEW.data,'$.track') NOT IN('student','parent') OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.target AND track=json_extract(NEW.data,'$.expected_track')) THEN RAISE(ABORT,'TRACK_CHANGED') END;
 UPDATE users SET track=json_extract(NEW.data,'$.track'),track_chosen=1 WHERE id=NEW.target;
 INSERT INTO notifications(user_id,text) VALUES(NEW.target,'Администратор обновил Ваш профиль участника. Пожалуйста, откройте кабинет заново. История участия и баллы сохранены отдельно для каждого профиля.');
END;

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
  INSERT INTO notifications(user_id,text)
    SELECT NEW.target,'Спасибо за участие! Ролик «'||mission_title||'» принят. Подведём итоги по просмотрам и пополним твою копилку не раньше '||
      strftime('%d.%m.%Y в %H:%M', payout_due_at,'+3 hours')||' МСК.'
    FROM submissions WHERE id=NEW.ref;
END;

DROP TRIGGER award_reject;
CREATE TRIGGER award_reject AFTER INSERT ON operations WHEN NEW.kind='reject' BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM submissions WHERE id=NEW.ref AND user_id=NEW.target AND status='pending'
  ) THEN RAISE(ABORT,'ALREADY_REVIEWED') END;
  UPDATE submissions SET status='rejected',reason=json_extract(NEW.data,'$.reason'),reviewed_by=NEW.actor WHERE id=NEW.ref;
  INSERT INTO notifications(user_id,text)
    SELECT NEW.target,'Ролик «'||mission_title||'» пока не подошёл. Подсказка: '||reason||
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

  INSERT INTO notifications(user_id,text)
    SELECT NEW.target,'Готовы итоги ролика «'||mission_title||'»! Просмотров: '||views||
      '. В твою копилку: +'||(base*(1-base_paid)+views_bonus)||'. '||
      CASE WHEN base_paid=0 AND spins_on_payout>0 THEN 'Бесплатных вращений: '||spins_on_payout||'. ' ELSE '' END||
      'Роликов ещё на проверке: '||(
        SELECT count(*) FROM submissions WHERE user_id=NEW.target AND status IN ('approved','pending') AND views IS NULL
      )||'.'
    FROM submissions WHERE id=NEW.ref;
  UPDATE submissions SET base_paid=1 WHERE id=NEW.ref;
END;
