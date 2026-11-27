-- A single spendable points balance for missions, referrals, spins and gifts.
INSERT INTO operations(id,kind,actor,target,ref,data) SELECT 'wallet_merge_'||id,'wallet_merge',id,id,'unified',json_object('amount',bonuses) FROM users WHERE bonuses>0;
INSERT INTO ledger(user_id,op_id,currency,amount,label) SELECT id,'wallet_merge_'||id,'bonuses',-bonuses,'Перенос в единый баланс' FROM users WHERE bonuses>0;
INSERT INTO ledger(user_id,op_id,currency,amount,label) SELECT id,'wallet_merge_'||id,'points',bonuses,'Объединение бонусов и баллов' FROM users WHERE bonuses>0;
UPDATE users SET points=points+bonuses,bonuses=0 WHERE bonuses>0;
DROP TRIGGER award_approve;
DROP TRIGGER wheel_spin;
DROP TRIGGER adjust_balance;
CREATE TRIGGER award_approve AFTER INSERT ON operations WHEN NEW.kind='approve' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM submissions WHERE id=NEW.ref AND user_id=NEW.target AND status='pending') THEN RAISE(ABORT,'ALREADY_REVIEWED') END;
 UPDATE submissions SET status='approved', reviewed_by=NEW.actor WHERE id=NEW.ref;
 UPDATE users SET points=points+(SELECT base FROM submissions WHERE id=NEW.ref), accepted=accepted+1, free_spins=free_spins+json_extract(NEW.data,'$.free_spins') WHERE id=NEW.target;
 INSERT INTO ledger(user_id,op_id,currency,amount,label) VALUES(NEW.target,NEW.id,'points',(SELECT base FROM submissions WHERE id=NEW.ref),'Ролик принят');
 INSERT INTO ledger(user_id,op_id,currency,amount,label) SELECT NEW.target,NEW.id,'free_spins',json_extract(NEW.data,'$.free_spins'),'За принятый ролик' WHERE json_extract(NEW.data,'$.free_spins')>0;
 INSERT INTO referrals(friend,inviter,op_id) SELECT id,inviter,NEW.id FROM users WHERE id=NEW.target AND inviter IS NOT NULL AND accepted=1 AND json_extract(NEW.data,'$.referral_enabled')=1;
 UPDATE users SET points=points+json_extract(NEW.data,'$.referral_bonus') WHERE id=(SELECT inviter FROM referrals WHERE friend=NEW.target AND op_id=NEW.id);
 INSERT INTO ledger(user_id,op_id,currency,amount,label) SELECT inviter,NEW.id,'points',json_extract(NEW.data,'$.referral_bonus'),'Приглашённый друг принят' FROM referrals WHERE friend=NEW.target AND op_id=NEW.id;
 INSERT INTO notifications(user_id,text) VALUES(NEW.target,'Ваш ролик принят! Баллы уже в личном кабинете.');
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
