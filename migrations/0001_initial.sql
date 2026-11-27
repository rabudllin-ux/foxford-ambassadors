PRAGMA foreign_keys = ON;
CREATE TABLE settings (id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL DEFAULT 1, data TEXT NOT NULL CHECK(json_valid(data)));
INSERT INTO settings(id,data) VALUES(1,'{"weekly_limit":3,"top_videos":10,"top_views":10000,"referral_bonus":50,"spin_cost":50,"free_spins_per_video":0,"wheel_enabled":false,"wheel_prizes":[{"points":0,"weight":5000},{"points":25,"weight":3000},{"points":50,"weight":1500},{"points":100,"weight":450},{"points":300,"weight":50}],"notice":"","referral_enabled":false}');
CREATE TABLE users (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, username TEXT NOT NULL DEFAULT '',
 points INTEGER NOT NULL DEFAULT 0 CHECK(points>=0), bonuses INTEGER NOT NULL DEFAULT 0 CHECK(bonuses>=0),
 free_spins INTEGER NOT NULL DEFAULT 0 CHECK(free_spins>=0), accepted INTEGER NOT NULL DEFAULT 0 CHECK(accepted>=0),
 views INTEGER NOT NULL DEFAULT 0 CHECK(views>=0), top_at TEXT, inviter TEXT REFERENCES users(id),
 role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('member','moderator','admin')),
 created_at TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE missions (
 id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL, difficulty TEXT NOT NULL CHECK(difficulty IN ('simple','complex')),
 base INTEGER NOT NULL CHECK(base>=0), bonus1 INTEGER NOT NULL CHECK(bonus1>=0), bonus2 INTEGER NOT NULL CHECK(bonus2>=0), bonus3 INTEGER NOT NULL CHECK(bonus3>=0),
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)), position INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE submissions (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), mission_id TEXT NOT NULL REFERENCES missions(id),
 mission_title TEXT NOT NULL, mission_version INTEGER NOT NULL, base INTEGER NOT NULL, bonus1 INTEGER NOT NULL, bonus2 INTEGER NOT NULL, bonus3 INTEGER NOT NULL,
 video_key TEXT UNIQUE NOT NULL, url TEXT NOT NULL, published_at TEXT NOT NULL, week TEXT NOT NULL, due_at TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN('pending','approved','rejected')), reason TEXT NOT NULL DEFAULT '',
 views INTEGER, views_bonus INTEGER, evidence TEXT, sampled_at TEXT, reviewed_by TEXT, settled_by TEXT,
 created_at TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX submission_queue ON submissions(status,due_at);
CREATE INDEX submission_user_week ON submissions(user_id,week);
CREATE TRIGGER submission_limit BEFORE INSERT ON submissions BEGIN
 SELECT CASE WHEN (SELECT count(*) FROM submissions WHERE user_id=NEW.user_id AND week=NEW.week)>=(SELECT json_extract(data,'$.weekly_limit') FROM settings WHERE id=1) THEN RAISE(ABORT,'WEEKLY_LIMIT') END;
END;
CREATE TABLE products (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL, category TEXT NOT NULL CHECK(category IN('certificate','tech')),
 price INTEGER NOT NULL CHECK(price>0), stock INTEGER NOT NULL DEFAULT 0 CHECK(stock>=0), min_videos INTEGER NOT NULL DEFAULT 0 CHECK(min_videos>=0),
 requires_top INTEGER NOT NULL DEFAULT 0 CHECK(requires_top IN(0,1)), active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)), version INTEGER NOT NULL DEFAULT 1
);
INSERT INTO products VALUES
 ('ozon','Сертификат Ozon','500 ₽ на то, что давно хотелось','certificate',500,0,3,0,1,1),
 ('airpods','AirPods','Техника для топ-амбассадоров. Модель уточнит администратор.','tech',2500,0,0,1,1,1),
 ('goldapple','Золотое яблоко','Подарочный сертификат на 500 ₽','certificate',500,0,3,0,0,1),
 ('wildberries','Сертификат Wildberries','Подарочный сертификат на 500 ₽','certificate',500,0,3,0,0,1);
CREATE TABLE orders (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), product_id TEXT NOT NULL REFERENCES products(id),
 product_name TEXT NOT NULL, price INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN('pending','processing','delivered','cancelled')),
 delivery TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE operations (
 id TEXT PRIMARY KEY, kind TEXT NOT NULL, actor TEXT NOT NULL REFERENCES users(id), target TEXT NOT NULL REFERENCES users(id),
 ref TEXT NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)), created_at TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE ledger (
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL REFERENCES users(id), op_id TEXT NOT NULL REFERENCES operations(id),
 currency TEXT NOT NULL CHECK(currency IN('points','bonuses','free_spins')), amount INTEGER NOT NULL, label TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE referrals (friend TEXT PRIMARY KEY REFERENCES users(id), inviter TEXT NOT NULL REFERENCES users(id), op_id TEXT NOT NULL REFERENCES operations(id));
CREATE TABLE notifications (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL REFERENCES users(id), text TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, sent_at TEXT, error TEXT, next_attempt_at TEXT NOT NULL DEFAULT '');
CREATE TABLE reset_events (id TEXT PRIMARY KEY, due_at TEXT NOT NULL, announced_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'scheduled' CHECK(status IN('scheduled','completed','cancelled')), restock TEXT NOT NULL CHECK(json_valid(restock)));
CREATE UNIQUE INDEX one_reset ON reset_events(status) WHERE status='scheduled';

CREATE TRIGGER award_approve AFTER INSERT ON operations WHEN NEW.kind='approve' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM submissions WHERE id=NEW.ref AND user_id=NEW.target AND status='pending') THEN RAISE(ABORT,'ALREADY_REVIEWED') END;
 UPDATE submissions SET status='approved', reviewed_by=NEW.actor WHERE id=NEW.ref;
 UPDATE users SET points=points+(SELECT base FROM submissions WHERE id=NEW.ref), accepted=accepted+1, free_spins=free_spins+json_extract(NEW.data,'$.free_spins') WHERE id=NEW.target;
 INSERT INTO ledger(user_id,op_id,currency,amount,label) VALUES(NEW.target,NEW.id,'points',(SELECT base FROM submissions WHERE id=NEW.ref),'Ролик принят');
 INSERT INTO ledger(user_id,op_id,currency,amount,label) SELECT NEW.target,NEW.id,'free_spins',json_extract(NEW.data,'$.free_spins'),'За принятый ролик' WHERE json_extract(NEW.data,'$.free_spins')>0;
 INSERT INTO referrals(friend,inviter,op_id) SELECT id,inviter,NEW.id FROM users WHERE id=NEW.target AND inviter IS NOT NULL AND accepted=1 AND json_extract(NEW.data,'$.referral_enabled')=1;
 UPDATE users SET bonuses=bonuses+json_extract(NEW.data,'$.referral_bonus') WHERE id=(SELECT inviter FROM referrals WHERE friend=NEW.target AND op_id=NEW.id);
 INSERT INTO ledger(user_id,op_id,currency,amount,label) SELECT inviter,NEW.id,'bonuses',json_extract(NEW.data,'$.referral_bonus'),'Приглашённый друг принят' FROM referrals WHERE friend=NEW.target AND op_id=NEW.id;
 INSERT INTO notifications(user_id,text) VALUES(NEW.target,'Ваш ролик принят! Баллы уже в личном кабинете.');
END;
CREATE TRIGGER award_reject AFTER INSERT ON operations WHEN NEW.kind='reject' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM submissions WHERE id=NEW.ref AND user_id=NEW.target AND status='pending') THEN RAISE(ABORT,'ALREADY_REVIEWED') END;
 UPDATE submissions SET status='rejected',reason=json_extract(NEW.data,'$.reason'),reviewed_by=NEW.actor WHERE id=NEW.ref;
 INSERT INTO notifications(user_id,text) VALUES(NEW.target,'Ролик отклонён. Причина: '||json_extract(NEW.data,'$.reason'));
END;
CREATE TRIGGER award_views AFTER INSERT ON operations WHEN NEW.kind='views' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM submissions WHERE id=NEW.ref AND user_id=NEW.target AND status='approved' AND views IS NULL AND due_at<=NEW.created_at) THEN RAISE(ABORT,'VIEWS_NOT_DUE_OR_SETTLED') END;
 UPDATE submissions SET views=json_extract(NEW.data,'$.views'),views_bonus=CASE WHEN json_extract(NEW.data,'$.views')>=5000 THEN bonus3 WHEN json_extract(NEW.data,'$.views')>=2000 THEN bonus2 WHEN json_extract(NEW.data,'$.views')>=500 THEN bonus1 ELSE 0 END,evidence=json_extract(NEW.data,'$.evidence'),sampled_at=json_extract(NEW.data,'$.sampled_at'),settled_by=NEW.actor WHERE id=NEW.ref;
 UPDATE users SET points=points+(SELECT views_bonus FROM submissions WHERE id=NEW.ref),views=views+json_extract(NEW.data,'$.views') WHERE id=NEW.target;
 INSERT INTO ledger(user_id,op_id,currency,amount,label) VALUES(NEW.target,NEW.id,'points',(SELECT views_bonus FROM submissions WHERE id=NEW.ref),'Бонус за просмотры');
 INSERT INTO notifications(user_id,text) VALUES(NEW.target,'Просмотры ролика проверены. Результат и бонус — в личном кабинете.');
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
CREATE TRIGGER wheel_spin AFTER INSERT ON operations WHEN NEW.kind='spin' BEGIN
 SELECT CASE WHEN (SELECT json_extract(data,'$.wheel_enabled') FROM settings WHERE id=1)!=1 OR (SELECT version FROM settings WHERE id=1)!=json_extract(NEW.data,'$.version') THEN RAISE(ABORT,'WHEEL_CHANGED') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.target AND ((json_extract(NEW.data,'$.free')=1 AND free_spins>0) OR (json_extract(NEW.data,'$.free')=0 AND bonuses>=json_extract(NEW.data,'$.cost')))) THEN RAISE(ABORT,'SPIN_BALANCE') END;
 UPDATE users SET free_spins=free_spins-CASE WHEN json_extract(NEW.data,'$.free')=1 THEN 1 ELSE 0 END,bonuses=bonuses-CASE WHEN json_extract(NEW.data,'$.free')=0 THEN json_extract(NEW.data,'$.cost') ELSE 0 END,points=points+json_extract(NEW.data,'$.points') WHERE id=NEW.target;
 INSERT INTO ledger(user_id,op_id,currency,amount,label) VALUES(NEW.target,NEW.id,CASE WHEN json_extract(NEW.data,'$.free')=1 THEN 'free_spins' ELSE 'bonuses' END,-CASE WHEN json_extract(NEW.data,'$.free')=1 THEN 1 ELSE json_extract(NEW.data,'$.cost') END,'Вращение колеса');
 INSERT INTO ledger(user_id,op_id,currency,amount,label) VALUES(NEW.target,NEW.id,'points',json_extract(NEW.data,'$.points'),'Приз колеса');
END;
CREATE TRIGGER adjust_balance AFTER INSERT ON operations WHEN NEW.kind='adjust' BEGIN
 SELECT CASE WHEN json_extract(NEW.data,'$.currency') NOT IN('points','bonuses','free_spins') THEN RAISE(ABORT,'CURRENCY') END;
 UPDATE users SET points=points+CASE WHEN json_extract(NEW.data,'$.currency')='points' THEN json_extract(NEW.data,'$.amount') ELSE 0 END, bonuses=bonuses+CASE WHEN json_extract(NEW.data,'$.currency')='bonuses' THEN json_extract(NEW.data,'$.amount') ELSE 0 END,free_spins=free_spins+CASE WHEN json_extract(NEW.data,'$.currency')='free_spins' THEN json_extract(NEW.data,'$.amount') ELSE 0 END WHERE id=NEW.target;
 INSERT INTO ledger(user_id,op_id,currency,amount,label) VALUES(NEW.target,NEW.id,json_extract(NEW.data,'$.currency'),json_extract(NEW.data,'$.amount'),json_extract(NEW.data,'$.reason'));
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
