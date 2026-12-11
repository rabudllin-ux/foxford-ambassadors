-- SQLite reference only. Review Telegram compatibility before applying.
PRAGMA foreign_keys=ON;
CREATE TABLE settings (id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL DEFAULT 1, data TEXT NOT NULL CHECK(json_valid(data)));

CREATE TABLE users (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, username TEXT NOT NULL DEFAULT '',
 points INTEGER NOT NULL DEFAULT 0 CHECK(points>=0), bonuses INTEGER NOT NULL DEFAULT 0 CHECK(bonuses>=0),
 free_spins INTEGER NOT NULL DEFAULT 0 CHECK(free_spins>=0), accepted INTEGER NOT NULL DEFAULT 0 CHECK(accepted>=0),
 views INTEGER NOT NULL DEFAULT 0 CHECK(views>=0), top_at TEXT, inviter TEXT REFERENCES users(id),
 role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('member','moderator','admin')),
 created_at TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
, track TEXT NOT NULL DEFAULT 'student' CHECK(track IN('student','parent')), track_chosen INTEGER NOT NULL DEFAULT 0 CHECK(track_chosen IN(0,1)), can_manage INTEGER NOT NULL DEFAULT 0 CHECK(can_manage IN(0,1)), access_version INTEGER NOT NULL DEFAULT 1 CHECK(access_version>0), name_search TEXT GENERATED ALWAYS AS (
  replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(lower(name), 'А', 'а'), 'Б', 'б'), 'В', 'в'), 'Г', 'г'), 'Д', 'д'), 'Е', 'е'), 'Ё', 'ё'),
  'Ж', 'ж'), 'З', 'з'), 'И', 'и'), 'Й', 'й'), 'К', 'к'), 'Л', 'л'),
  'М', 'м'), 'Н', 'н'), 'О', 'о'), 'П', 'п'), 'Р', 'р'), 'С', 'с'),
  'Т', 'т'), 'У', 'у'), 'Ф', 'ф'), 'Х', 'х'), 'Ц', 'ц'), 'Ч', 'ч'),
  'Ш', 'ш'), 'Щ', 'щ'), 'Ъ', 'ъ'), 'Ы', 'ы'), 'Ь', 'ь'), 'Э', 'э'), 'Ю', 'ю'),
  'Я', 'я')
) VIRTUAL);

CREATE TABLE missions (
 id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL, difficulty TEXT NOT NULL CHECK(difficulty IN ('simple','complex')),
 base INTEGER NOT NULL CHECK(base>=0), bonus1 INTEGER NOT NULL CHECK(bonus1>=0), bonus2 INTEGER NOT NULL CHECK(bonus2>=0), bonus3 INTEGER NOT NULL CHECK(bonus3>=0),
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)), position INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1
, started_at TEXT, track TEXT NOT NULL DEFAULT 'student' CHECK(track IN('student','parent')), proof_type TEXT NOT NULL DEFAULT 'link' CHECK(proof_type IN('link','fact','screenshot')), platforms TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(platforms)), reach_enabled INTEGER NOT NULL DEFAULT 0 CHECK(reach_enabled IN(0,1)), reach_terms TEXT NOT NULL DEFAULT '', deadline TEXT, archived_at TEXT, reach_table INTEGER NOT NULL DEFAULT 0 CHECK(reach_table IN(0,1)));

CREATE TABLE submissions (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), mission_id TEXT NOT NULL REFERENCES missions(id),
 mission_title TEXT NOT NULL, mission_version INTEGER NOT NULL, base INTEGER NOT NULL, bonus1 INTEGER NOT NULL, bonus2 INTEGER NOT NULL, bonus3 INTEGER NOT NULL,
 video_key TEXT UNIQUE NOT NULL, url TEXT NOT NULL, published_at TEXT NOT NULL, week TEXT NOT NULL, due_at TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN('pending','approved','rejected')), reason TEXT NOT NULL DEFAULT '',
 views INTEGER, views_bonus INTEGER, evidence TEXT, sampled_at TEXT, reviewed_by TEXT, settled_by TEXT,
 created_at TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
, payout_due_at TEXT GENERATED ALWAYS AS
  (strftime('%Y-%m-%dT%H:%M:%fZ', created_at, '+14 days')) VIRTUAL, base_paid INTEGER NOT NULL DEFAULT 0 CHECK (base_paid IN (0,1)), spins_on_payout INTEGER NOT NULL DEFAULT 0 CHECK (spins_on_payout >= 0), referral_on_payout INTEGER CHECK (referral_on_payout >= 0), track TEXT NOT NULL DEFAULT 'student' CHECK(track IN('student','parent')), platform TEXT NOT NULL DEFAULT 'tiktok', comment TEXT NOT NULL DEFAULT '', attachment_id TEXT, reach_enabled INTEGER NOT NULL DEFAULT 0 CHECK(reach_enabled IN(0,1)), reach_terms TEXT NOT NULL DEFAULT '', reach_settled INTEGER NOT NULL DEFAULT 0 CHECK(reach_settled IN(0,1)), reach_table INTEGER NOT NULL DEFAULT 0 CHECK(reach_table IN(0,1)), reach_count INTEGER CHECK(reach_count BETWEEN 0 AND 1000000000));

CREATE INDEX submission_queue ON submissions(status,due_at);

CREATE INDEX submission_user_week ON submissions(user_id,week);

CREATE TABLE products (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL, category TEXT NOT NULL CHECK(category IN('certificate','tech')),
 price INTEGER NOT NULL CHECK(price>0), stock INTEGER NOT NULL DEFAULT 0 CHECK(stock>=0), min_videos INTEGER NOT NULL DEFAULT 0 CHECK(min_videos>=0),
 requires_top INTEGER NOT NULL DEFAULT 0 CHECK(requires_top IN(0,1)), active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)), version INTEGER NOT NULL DEFAULT 1
, track TEXT NOT NULL DEFAULT 'student' CHECK(track IN('student','parent')), kind TEXT NOT NULL DEFAULT 'certificate' CHECK(kind IN('certificate','tech','merch','foxies','promo','other')), image_id TEXT REFERENCES catalog_images(id));

CREATE TABLE orders (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), product_id TEXT NOT NULL REFERENCES products(id),
 product_name TEXT NOT NULL, price INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN('pending','processing','delivered','cancelled')),
 delivery TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
, track TEXT NOT NULL DEFAULT 'student' CHECK(track IN('student','parent')));

CREATE TABLE operations (
 id TEXT PRIMARY KEY, kind TEXT NOT NULL, actor TEXT NOT NULL REFERENCES users(id), target TEXT NOT NULL REFERENCES users(id),
 ref TEXT NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)), created_at TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
, track TEXT NOT NULL DEFAULT 'student' CHECK(track IN('student','parent')));

CREATE TABLE ledger (
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL REFERENCES users(id), op_id TEXT NOT NULL REFERENCES operations(id),
 currency TEXT NOT NULL CHECK(currency IN('points','bonuses','free_spins')), amount INTEGER NOT NULL, label TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
, track TEXT NOT NULL DEFAULT 'student' CHECK(track IN('student','parent')));

CREATE TABLE referrals (friend TEXT PRIMARY KEY REFERENCES users(id), inviter TEXT NOT NULL REFERENCES users(id), op_id TEXT NOT NULL REFERENCES operations(id));

CREATE TABLE notifications (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL REFERENCES users(id), text TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, sent_at TEXT, error TEXT, next_attempt_at TEXT NOT NULL DEFAULT '', lease_token TEXT, lease_until TEXT, event TEXT NOT NULL DEFAULT '', track TEXT NOT NULL DEFAULT 'student', op_id TEXT);

CREATE TABLE reset_events (id TEXT PRIMARY KEY, due_at TEXT NOT NULL, announced_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'scheduled' CHECK(status IN('scheduled','completed','cancelled')), restock TEXT NOT NULL CHECK(json_valid(restock)));

CREATE UNIQUE INDEX one_reset ON reset_events(status) WHERE status='scheduled';

CREATE INDEX legacy_video_number ON submissions(ltrim(substr(video_key,8),'0'))
WHERE video_key GLOB 'tiktok:0*';

CREATE INDEX notification_queue ON notifications(next_attempt_at) WHERE sent_at IS NULL;

CREATE INDEX ledger_user_history ON ledger(user_id,id DESC);

CREATE INDEX order_user_history ON orders(user_id,created_at DESC);

CREATE TABLE parent_wallets(user_id TEXT PRIMARY KEY REFERENCES users(id),points INTEGER NOT NULL DEFAULT 0 CHECK(points>=0),free_spins INTEGER NOT NULL DEFAULT 0 CHECK(free_spins>=0),accepted INTEGER NOT NULL DEFAULT 0 CHECK(accepted>=0));

CREATE TABLE parent_settings(id INTEGER PRIMARY KEY CHECK(id=1),version INTEGER NOT NULL DEFAULT 1,data TEXT NOT NULL CHECK(json_valid(data)));

CREATE TABLE attachments(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),track TEXT NOT NULL CHECK(track='parent'),mime TEXT NOT NULL,size INTEGER NOT NULL CHECK(size>0 AND size<=1048576),bytes BLOB NOT NULL,created_at TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now')));

CREATE INDEX attachment_user ON attachments(user_id,created_at);

CREATE UNIQUE INDEX attachment_submission ON submissions(attachment_id) WHERE attachment_id IS NOT NULL;

CREATE INDEX mission_track ON missions(track,active,position);

CREATE INDEX product_track ON products(track,active,price);

CREATE INDEX submission_track ON submissions(track,status,created_at);

CREATE INDEX ledger_track ON ledger(user_id,track,id DESC);

CREATE UNIQUE INDEX parent_mission_once ON submissions(user_id,mission_id) WHERE track='parent' AND status IN('pending','approved');

CREATE TABLE catalog_images(id TEXT PRIMARY KEY, actor TEXT NOT NULL REFERENCES users(id),track TEXT NOT NULL CHECK(track IN('student','parent')),mime TEXT NOT NULL,bytes BLOB NOT NULL CHECK(length(bytes)<=1048576),created_at TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now')));

CREATE INDEX notifications_operation ON notifications(op_id);

CREATE TABLE notification_templates(track TEXT NOT NULL CHECK(track IN('student','parent')),event TEXT NOT NULL,body TEXT NOT NULL DEFAULT '',version INTEGER NOT NULL DEFAULT 1,PRIMARY KEY(track,event));

CREATE INDEX submissions_mission_history ON submissions(track,mission_id,id);

CREATE INDEX operations_track_history ON operations(track,created_at DESC,id DESC);
