-- Existing submissions keep their original, manually specified bonus terms.
ALTER TABLE missions ADD COLUMN reach_table INTEGER NOT NULL DEFAULT 0 CHECK(reach_table IN(0,1));
ALTER TABLE submissions ADD COLUMN reach_table INTEGER NOT NULL DEFAULT 0 CHECK(reach_table IN(0,1));
ALTER TABLE submissions ADD COLUMN reach_count INTEGER CHECK(reach_count BETWEEN 0 AND 1000000000);
CREATE INDEX submissions_mission_history ON submissions(track,mission_id,id);
CREATE INDEX operations_track_history ON operations(track,created_at DESC,id DESC);

DROP TRIGGER snapshot_parent_reach;
CREATE TRIGGER snapshot_parent_reach AFTER INSERT ON submissions WHEN NEW.track='parent' BEGIN
 UPDATE submissions SET reach_table=(SELECT reach_table FROM missions WHERE id=NEW.mission_id),reach_enabled=(SELECT reach_enabled FROM missions WHERE id=NEW.mission_id),reach_terms=(SELECT reach_terms FROM missions WHERE id=NEW.mission_id) WHERE id=NEW.id;
END;

DROP TRIGGER parent_reach_bonus;
CREATE TRIGGER parent_reach_bonus AFTER INSERT ON operations WHEN NEW.kind='parent_reach_bonus' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM submissions WHERE id=NEW.ref AND user_id=NEW.target AND track='parent' AND status='approved' AND reach_enabled=1 AND reach_settled=0 AND payout_due_at<=NEW.created_at) THEN RAISE(ABORT,'REACH_NOT_DUE_OR_SETTLED') END;
 SELECT CASE WHEN json_type(NEW.data,'$.amount')!='integer' OR json_extract(NEW.data,'$.amount') NOT BETWEEN 0 AND 1000000 OR length(trim(json_extract(NEW.data,'$.evidence')))<5 THEN RAISE(ABORT,'REACH_INVALID') END;
 SELECT CASE WHEN EXISTS(
   SELECT 1 FROM submissions WHERE id=NEW.ref AND reach_table=1 AND (
     coalesce(json_type(NEW.data,'$.reach_count'),'')!='integer'
     OR json_extract(NEW.data,'$.reach_count') NOT BETWEEN 0 AND 1000000000
     OR json_extract(NEW.data,'$.amount') != CASE
       WHEN json_extract(NEW.data,'$.reach_count')>=5000 THEN bonus3
       WHEN json_extract(NEW.data,'$.reach_count')>=2000 THEN bonus2
       WHEN json_extract(NEW.data,'$.reach_count')>=500 THEN bonus1 ELSE 0 END
   )
 ) THEN RAISE(ABORT,'REACH_INVALID') END;
 UPDATE submissions SET reach_count=json_extract(NEW.data,'$.reach_count'),reach_settled=1,views_bonus=json_extract(NEW.data,'$.amount'),evidence=json_extract(NEW.data,'$.evidence'),settled_by=NEW.actor WHERE id=NEW.ref;
 UPDATE parent_wallets SET points=points+json_extract(NEW.data,'$.amount') WHERE user_id=NEW.target;
 INSERT INTO ledger(user_id,op_id,currency,amount,label,track) SELECT NEW.target,NEW.id,'points',json_extract(NEW.data,'$.amount'),'Бонус за охваты: '||mission_title,'parent' FROM submissions WHERE id=NEW.ref;
 INSERT INTO notifications(user_id,event,track,op_id,text) SELECT NEW.target,'reach','parent',NEW.id,'Спасибо, что делитесь впечатлениями! Итоги миссии «'||mission_title||'»: бонус за охваты — '||json_extract(NEW.data,'$.amount')||' баллов. Подробности — в Вашем кабинете.' FROM submissions WHERE id=NEW.ref;
END;
