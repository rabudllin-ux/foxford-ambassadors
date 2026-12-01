-- The evidence window follows publication. The earliest settlement follows submission.
ALTER TABLE submissions ADD COLUMN payout_due_at TEXT GENERATED ALWAYS AS
  (strftime('%Y-%m-%dT%H:%M:%fZ', created_at, '+14 days')) VIRTUAL;
ALTER TABLE submissions ADD COLUMN base_paid INTEGER NOT NULL DEFAULT 0 CHECK (base_paid IN (0,1));
ALTER TABLE submissions ADD COLUMN spins_on_payout INTEGER NOT NULL DEFAULT 0 CHECK (spins_on_payout >= 0);
ALTER TABLE submissions ADD COLUMN referral_on_payout INTEGER CHECK (referral_on_payout >= 0);

-- The old approval trigger issued base, spins and referral together, including
-- for submissions whose views are still awaiting review. Preserve those payments.
UPDATE submissions SET base_paid=1 WHERE status='approved';
DROP TRIGGER award_approve;
DROP TRIGGER award_views;
DROP TRIGGER award_reject;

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
