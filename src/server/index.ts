import { auditActions, auditCategories, reachBonus } from "./program.ts";
import { verifyTelegram } from "./auth.ts";
import { HttpError, readJsonBody as body, secureResponse, boundedBytes } from "./security.ts";
import {
  videoIdentity,
  publicationIdentity,
  publicationPlatforms,
  weekKey,
  validatePrizes,
  selectPrize,
  randomSample,
  supportChatUrl,
} from "./domain.ts";

interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  BOT_TOKEN?: string;
  telegramFetch?: (url: string, init: RequestInit) => Promise<Response>;
  BOT_USERNAME?: string;
  OWNER_TELEGRAM_ID?: string;
  API_RATE_LIMITER: RateLimit;
}
type Row = Record<string, any>;
const json = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...(status === 429 ? { "Retry-After": "60" } : {}),
    },
  });
const statement = (env: Env, sql: string, ...values: any[]) =>
  env.DB.prepare(sql).bind(...values);
const first = async (
  env: Env,
  sql: string,
  ...values: any[]
): Promise<Row | null> => statement(env, sql, ...values).first<Row>();
const rows = async (env: Env, sql: string, ...values: any[]): Promise<Row[]> =>
  (await statement(env, sql, ...values).all<Row>()).results;
type Track = "student" | "parent";
function trackValue(value: unknown): Track {
  if (value !== "student" && value !== "parent") fail("Подскажите, Вы родитель или ученик.");
  return value as Track;
}
const settings = async (env: Env, track: Track = "student") => {
  const row = (await first(env, track === "parent" ? "SELECT * FROM parent_settings WHERE id=1" : "SELECT * FROM settings WHERE id=1"))!;
  return { support_chat_url: "", ...JSON.parse(row.data), ...(track === "parent" ? {wheel_enabled:false,free_spins_per_video:0} : {}), version: row.version };
};
const fail = (message: string, status = 400): never => {
  throw new HttpError(status, message);
};
function textField(value: unknown, label: string, max = 200, min = 1): string {
  if (
    typeof value !== "string" ||
    value.trim().length < min ||
    value.trim().length > max
  )
    fail(`Проверьте поле «${label}» (${min}–${max} символов).`);
  return (value as string).trim();
}
function integer(value: unknown, label: string, min = 0, max = 100000): number {
  if (
    !Number.isSafeInteger(value) ||
    (value as number) < min ||
    (value as number) > max
  )
    fail(`«${label}»: целое число от ${min} до ${max}.`);
  return value as number;
}
async function userFor(request: Request, env: Env): Promise<Row> {
  if (!env.BOT_TOKEN)
    fail("Подключение Telegram ещё настраивается. Каталог уже доступен.", 503);
  const auth = request.headers.get("Authorization") || "";
  if (!auth.startsWith("tma "))
    fail("Откройте приложение через Telegram.", 401);
  let user;
  try {
    user = await verifyTelegram(auth.slice(4), env.BOT_TOKEN!);
  } catch (e) {
    return fail((e as Error).message, 401);
  }
  // Limit by the verified Telegram identity, before touching D1. No shared-IP
  // limit: an entire school may use the same network.
  if (!(await env.API_RATE_LIMITER.limit({
    key: `foxford:${user.id}`, delta: request.method === "POST" ? 4 : 1,
  })).success) fail("Слишком много запросов. Подождите минуту и повторите.", 429);
  const inviter =
    user.inviter &&
    user.inviter !== user.id &&
    (await first(env, "SELECT id FROM users WHERE id=?", user.inviter))
      ? user.inviter
      : null;
  await statement(
    env,
    `INSERT INTO users(id,name,username,inviter) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,username=excluded.username`,
    user.id,
    user.name,
    user.username,
    inviter,
  ).run();
  const current = (await first(
    env,
    "SELECT * FROM users WHERE id=?",
    user.id,
  ))!;
  const wallet = current.track === "parent" ? await first(env, "SELECT points,free_spins,accepted FROM parent_wallets WHERE user_id=?", current.id) : null;
  if (current.track === "parent" && !wallet) fail("Не удалось открыть Вашу копилку. Пожалуйста, напишите администратору.",503);
  return {
    ...current,
    ...(wallet && { ...wallet, views: 0, top_at: null }),
    role: user.id === env.OWNER_TELEGRAM_ID ? "admin" : current.role,
    owner: user.id === env.OWNER_TELEGRAM_ID,
  };
}
function canManage(user: Row) {
  return Boolean(user.owner || user.role === "admin" && user.can_manage);
}
function admin(user: Row, manage = false) {
  if (manage ? !canManage(user) : !["admin", "moderator"].includes(user.role))
    fail("Недостаточно прав.", 403);
}
function keyFor(request: Request) {
  const id = request.headers.get("Idempotency-Key") || "";
  if (!/^[a-zA-Z0-9_-]{16,80}$/.test(id))
    fail("Отсутствует ключ операции. Обновите страницу.");
  return id;
}
async function operation(
  env: Env,
  request: Request,
  user: Row,
  kind: string,
  target: string,
  ref: string,
  data: Row,
  track: Track = user.track || "student",
) {
  if (track === "parent" && kind !== "track_change") kind = "parent_" + kind;
  const id = keyFor(request);
  const existing = await first(env, "SELECT * FROM operations WHERE id=?", id);
  if (existing) {
    if (
      existing.actor !== user.id ||
      existing.kind !== kind ||
      existing.target !== target ||
      existing.ref !== ref
      || existing.track !== track
    )
      fail("Этот ключ уже использован для другой операции.", 409);
    return { id, ...JSON.parse(existing.data) };
  }
  try {
    await statement(
      env,
      "INSERT INTO operations(id,kind,actor,target,ref,data,track) VALUES(?,?,?,?,?,?,?)",
      id,
      kind,
      user.id,
      target,
      ref,
      JSON.stringify(data),
      track,
    ).run();
  } catch (error) {
    // Concurrent identical retries can lose the insert race; return the committed result.
    const saved = await first(env, "SELECT * FROM operations WHERE id=?", id);
    if (
      saved &&
      saved.actor === user.id &&
      saved.kind === kind &&
      saved.target === target &&
      saved.ref === ref && saved.track === track
    )
      return { id, ...JSON.parse(saved.data) };
    throw error;
  }
  return { id, ...data };
}
async function saveCatalogEntry(
  env: Env, user: Row, key: string, kind: "mission_update" | "product_update",
  id: string, track: Track, write: D1PreparedStatement, conflict: string,
) {
  const operationKind = track === "parent" ? "parent_" + kind : kind;
  const [change] = await env.DB.batch([
    write,
    statement(env, `INSERT INTO operations(id,kind,actor,target,ref,data,track)
      SELECT ?,?,?,?,?,'{}',? WHERE changes()=1`, key, operationKind, user.id, user.id, id, track),
  ]);
  if (change.meta.changes) return json({ id });
  const saved = await first(env,"SELECT actor,kind,ref,track FROM operations WHERE id=?",key);
  if (saved && saved.actor === user.id && saved.kind === operationKind && saved.ref === id && saved.track === track)
    return json({ id });
  return fail(conflict,409);
}
async function publicData(env: Env, track: Track = "student") {
  return {
    track,
    missions: await rows(
      env,
      "SELECT * FROM missions WHERE active=1 AND archived_at IS NULL AND (deadline IS NULL OR deadline>=strftime('%Y-%m-%dT%H:%M:%fZ','now')) AND track=? ORDER BY position,id", track,
    ),
    products: await rows(
      env,
      "SELECT * FROM products WHERE active=1 AND track=? ORDER BY price,id", track,
    ),
    settings: await settings(env, track),
    bot_username: env.BOT_USERNAME || "",
    telegram_ready: Boolean(env.BOT_TOKEN),
  };
}
async function me(env: Env, user: Row) {
  const participation = await rows(env, `SELECT mission_id, sum(status='pending') AS pending,
    sum(status='approved') AS approved, sum(status='rejected') AS rejected
    FROM submissions WHERE user_id=? AND track=? GROUP BY mission_id`, user.id, user.track);
  return {
    user,
    parent_earned: user.track === "parent" ? (await first(env, `
      SELECT coalesce(sum(l.amount),0) AS total FROM ledger l JOIN operations o ON o.id=l.op_id
      WHERE l.user_id=? AND l.track='parent' AND l.currency='points' AND l.amount>0
        AND o.kind IN ('parent_approve','parent_reach_bonus','parent_adjust')`,user.id))?.total : null,
    video_counts: await first(env,
      "SELECT count(CASE WHEN status='pending' THEN 1 END) AS pending, count(CASE WHEN status='rejected' THEN 1 END) AS rejected FROM submissions WHERE user_id=? AND track=?",
      user.id,user.track,
    ),
    submissions: await rows(
      env,
      "SELECT * FROM submissions WHERE user_id=? AND track=? ORDER BY created_at DESC LIMIT 100",
      user.id,user.track,
    ),
    orders: await rows(
      env,
      "SELECT * FROM orders WHERE user_id=? AND track=? ORDER BY created_at DESC LIMIT 100",
      user.id,user.track,
    ),
    ledger: await rows(
      env,
      "SELECT * FROM ledger WHERE user_id=? AND track=? ORDER BY id DESC LIMIT 100",
      user.id,user.track,
    ),
    referrals: user.track === "parent" ? {count:0} : await first(
      env,
      "SELECT count(*) AS count FROM referrals WHERE inviter=?",
      user.id,
    ),
    mission_participation: participation,
    completed_missions: participation.filter(m => m.pending || m.approved).map(m => ({mission_id:m.mission_id})),
    reset: user.track === "parent" ? null : await first(
      env,
      "SELECT * FROM reset_events WHERE status='scheduled'",
    ),
  };
}
async function api(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url),
    path = url.pathname,
    method = request.method;
  if (
    request.headers.get("Origin") &&
    request.headers.get("Origin") !== url.origin
  )
    fail("Недопустимый источник запроса.", 403);
  if (method === "GET" && path === "/api/public")
    return json(await publicData(env, request.headers.has("Authorization") ? (await userFor(request,env)).track : "student"));
  if (method === "GET" && path === "/api/health")
    return json({
      ok: Boolean(await first(env, "SELECT id FROM settings WHERE id=1")),
      telegram_ready: Boolean(env.BOT_TOKEN),
    });
  if (method === "GET" && path.startsWith("/api/catalog-images/")) {
    const id=path.slice("/api/catalog-images/".length);
    const viewer=request.headers.has("Authorization") ? await userFor(request,env) : null;
    const image=await first(env,"SELECT mime,bytes FROM catalog_images WHERE id=? AND (?=1 OR EXISTS(SELECT 1 FROM products WHERE image_id=? AND active=1))",id,viewer && canManage(viewer) ? 1 : 0,id);
    if(!image) fail("Фото не найдено.",404);
    const b=image!.bytes; const bytes=b instanceof ArrayBuffer ? b : ArrayBuffer.isView(b) ? new Uint8Array(b.buffer,b.byteOffset,b.byteLength) : Uint8Array.from(b);
    return new Response(bytes instanceof ArrayBuffer ? bytes : new Uint8Array(bytes).buffer as ArrayBuffer,{headers:{"Content-Type":image!.mime,"Cache-Control":"private,no-store"}});
  }
  const user = await userFor(request, env);
  const adminTrack = path.startsWith("/api/admin/") ? trackValue(request.headers.get("X-Admin-Track") || "student") : user.track;
  if (method === "GET" && path === "/api/me") return json(await me(env, user));
  if (method === "POST" && path === "/api/track") {
    const b = await body(request), track = trackValue(b.track);
    await statement(env,"UPDATE users SET track=?,track_chosen=1,inviter=CASE WHEN inviter IN(SELECT id FROM users WHERE track=?) THEN inviter ELSE NULL END WHERE id=? AND track_chosen=0",track,track,user.id).run();
    const saved = await first(env,"SELECT track FROM users WHERE id=?",user.id);
    if (saved?.track !== track) fail("Профиль участника уже выбран. Если нужно его изменить, напишите администратору.",409);
    return json({ok:true});
  }
  if (method === "POST" && !path.startsWith("/api/admin/") && !user.track_chosen)
    fail("Сначала подскажите в кабинете, Вы родитель или ученик.",409);
  if (method === "POST" && path === "/api/attachments") {
    if (user.track !== "parent") fail("К родительским миссиям можно приложить скриншот.",403);
    const bytes = await boundedBytes(request,1048576), mime = request.headers.get("Content-Type") || "";
    const png = bytes.length > 8 && [137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v);
    const jpeg = bytes.length > 3 && bytes[0]===255 && bytes[1]===216 && bytes[2]===255;
    const webp = bytes.length > 12 && new TextDecoder().decode(bytes.slice(0,4))==="RIFF" && new TextDecoder().decode(bytes.slice(8,12))==="WEBP";
    if (!(mime === "image/png" && png || mime === "image/jpeg" && jpeg || mime === "image/webp" && webp)) fail("Можно загрузить PNG, JPEG или WebP до 1 МБ.");
    const id = keyFor(request);
    await statement(env,`INSERT INTO attachments(id,user_id,track,mime,size,bytes)
      SELECT ?,?,'parent',?,?,? WHERE NOT EXISTS(SELECT 1 FROM attachments WHERE id=?)`,
      id,user.id,mime,bytes.length,bytes.buffer,id).run().catch(error=>{
      if (String(error).includes("UPLOAD_LIMIT")) fail("На сегодня лимит загрузок исчерпан. Попробуйте завтра.",429);
      throw error;
    });
    const saved = await first(env,"SELECT user_id FROM attachments WHERE id=?",id);
    if (saved?.user_id !== user.id) fail("Ключ файла уже использован.",409);
    return json({id});
  }
  if (method === "GET" && path.startsWith("/api/attachments/")) {
    const id = path.slice("/api/attachments/".length);
    const file = await first(env,"SELECT * FROM attachments WHERE id=?",id);
    if (!file || (file.user_id !== user.id && (! ["moderator","admin"].includes(user.role) || !await first(env,"SELECT id FROM submissions WHERE attachment_id=?",id)))) fail("Скриншот недоступен.",404);
    const stored = file!.bytes;
    const bytes = stored instanceof ArrayBuffer ? new Uint8Array(stored) : ArrayBuffer.isView(stored) ? new Uint8Array(stored.buffer,stored.byteOffset,stored.byteLength) : Array.isArray(stored) ? Uint8Array.from(stored) : null;
    if (!bytes || bytes.byteLength !== file!.size) return fail("Не удалось прочитать скриншот.",500);
    return new Response(new Uint8Array(bytes).buffer as ArrayBuffer,{headers:{"Content-Type":file!.mime,"Cache-Control":"private, no-store","Content-Disposition":"inline"}});
  }
  if (method === "POST" && path === "/api/submissions") {
    const b = await body(request),
      id = keyFor(request),
      comment = textField(b.comment || "", "Комментарий", 2000,0),
      normalized = b.url ? publicationIdentity(textField(b.url, "Ссылка", 2000)) : null;
    async function alreadySubmitted() {
      const existing = await first(env, "SELECT * FROM submissions WHERE id=?", id);
      if (!existing) return false;
      if (
        existing.user_id !== user.id ||
        (user.track === "student" && normalized && existing.video_key.replace(/^tiktok:0+/, "tiktok:") !== normalized.key) ||
        (user.track === "parent" && (existing.url !== (normalized?.url || "") || existing.comment !== comment || (existing.attachment_id || null) !== (b.attachment_id || null))) || existing.track !== user.track ||
        existing.mission_id !== b.mission_id
      )
        fail("Ключ заявки уже использован.", 409);
      return true;
    }
    if (await alreadySubmitted()) return json({ id });
    const mission = await first(
      env,
      "SELECT * FROM missions WHERE id=? AND active=1 AND track=?",
      String(b.mission_id),user.track,
    );
    if (!mission) fail("Миссия больше не доступна.", 404);
    if (mission!.proof_type === "link" && !normalized) fail("Добавьте ссылку на публикацию.");
    const allowed = JSON.parse(mission!.platforms);
    if (normalized && allowed.length && !allowed.includes(normalized.platform)) fail("Эта платформа не подходит для выбранной миссии.");
    const published = user.track === "parent" ? new Date() : new Date(String(b.published_at));
    if (
      !Number.isFinite(published.getTime()) ||
      published.getTime() > Date.now() ||
      published.getTime() < Date.now() - 14 * 86400_000
    )
      fail(
        "Отправьте ролик в течение 14 дней после публикации. Дата не может быть в будущем.",
      );
    if (b.confirmed !== true) fail("Подтвердите выполнение требований миссии.");
    await statement(
      env,
      "INSERT INTO submissions(id,user_id,mission_id,mission_title,mission_version,base,bonus1,bonus2,bonus3,video_key,url,published_at,week,due_at,track,platform,comment,attachment_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      id,
      user.id,
      mission!.id,
      mission!.title,
      mission!.version,
      mission!.base,
      mission!.bonus1,
      mission!.bonus2,
      mission!.bonus3,
      user.track === "parent" ? "parent:"+id : normalized!.key,
      normalized?.url || "",
      published.toISOString(),
      weekKey(published),
      new Date(published.getTime() + 14 * 86400_000).toISOString(),
      user.track, normalized?.platform || "fact", comment,
      b.attachment_id ? textField(b.attachment_id,"Скриншот",80) : null,
    ).run().catch(async (error) => {
      if (!(await alreadySubmitted())) throw error;
    });
    return json({ id }, 201);
  }
  if (method === "POST" && path === "/api/redeem") {
    const b = await body(request);
    return json(
      await operation(
        env,
        request,
        user,
        "redeem",
        user.id,
        textField(b.product_id, "Подарок", 80),
          { expected_price: integer(b.expected_price, "Цена подарка", 0, 1000000000) },
      ),
    );
  }
  if (method === "POST" && path === "/api/spin") {
    if(user.track === "parent") fail("Колесо недоступно для родительского профиля.",403);
    const config = await settings(env,user.track),
      cached = await first(
        env,
        "SELECT * FROM operations WHERE id=?",
        keyFor(request),
      );
    if (cached)
      return json(
        await operation(env, request, user, "spin", user.id, "wheel", {}),
      );
    if (!config.wheel_enabled)
      fail("Колесо пока закрыто. Администратор сообщит о запуске.", 409);
    const b = await body(request);
    const expectedCost = integer(b.expected_cost, "Подтверждённая стоимость вращения", 0);
    if (expectedCost !== (user.free_spins > 0 ? 0 : config.spin_cost))
      fail("Стоимость или бесплатные попытки изменились. Обновите данные и подтвердите вращение ещё раз.", 409);
    const prizes = validatePrizes(config.wheel_prizes),
      prize = selectPrize(prizes, randomSample());
    return json(
      await operation(env, request, user, "spin", user.id, "wheel", {
        points: prize.points,
        index: prize.index,
        cost: config.spin_cost,
        free: user.free_spins > 0 ? 1 : 0,
        version: config.version,
        prizes,
      }),
    );
  }
  if (!path.startsWith("/api/admin/")) fail("Не найдено.", 404);
  admin(user);
  user.track = adminTrack;
  if (method === "GET" && path === "/api/admin/overview") {
    // Reviewers need videos and review history, never certificate codes or wallets.
    const owner = canManage(user);
    return json({
      ...(await publicData(env,adminTrack)),
      all_missions: await rows(
        env,
        "SELECT * FROM missions WHERE track=? ORDER BY position,id",adminTrack,
      ),
      all_products: owner ? await rows(env, "SELECT * FROM products WHERE track=? ORDER BY price,id",adminTrack) : [],
      users: owner ? await rows(
        env,
        adminTrack === "parent" ? "SELECT u.*,w.points,w.free_spins,w.accepted,0 AS views,NULL AS top_at FROM users u JOIN parent_wallets w ON w.user_id=u.id WHERE u.track='parent' ORDER BY u.created_at DESC LIMIT 200" : "SELECT * FROM users WHERE track='student' ORDER BY created_at DESC LIMIT 200",
      ) : [],
      submissions: await rows(
        env,
        `SELECT s.*, u.name AS user_name FROM submissions s JOIN users u ON u.id=s.user_id WHERE s.track=?
         ORDER BY CASE WHEN s.status='pending' OR (s.status='approved' AND s.views IS NULL AND s.payout_due_at<=strftime('%Y-%m-%dT%H:%M:%fZ','now')) THEN 0 ELSE 1 END,
           CASE WHEN s.status='pending' THEN s.created_at WHEN s.status='approved' AND s.views IS NULL THEN s.payout_due_at END ASC,
           s.created_at DESC LIMIT 200`,adminTrack,
      ),
      orders: owner ? await rows(
        env,
        "SELECT o.*,u.name AS user_name FROM orders o JOIN users u ON u.id=o.user_id WHERE o.track=? ORDER BY o.created_at DESC LIMIT 200",adminTrack,
      ) : [],
      notification_templates: owner ? await rows(env,"SELECT * FROM notification_templates WHERE track=?",adminTrack) : [],
      audience_counts: owner ? await rows(env,"SELECT CASE WHEN track_chosen=1 THEN track ELSE 'unselected' END track,count(*) n FROM users GROUP BY 1") : [],
      broadcasts: owner ? await rows(env,"SELECT o.id,o.data,o.created_at,count(n.id) total,sum(CASE WHEN n.sent_at IS NOT NULL THEN 1 ELSE 0 END) sent,sum(CASE WHEN n.sent_at IS NULL AND n.attempts>=6 THEN 1 ELSE 0 END) failed FROM operations o LEFT JOIN notifications n ON n.op_id=o.id WHERE o.kind IN('broadcast','parent_broadcast') AND o.track=? GROUP BY o.id ORDER BY o.created_at DESC LIMIT 20",adminTrack) : [],
      operations: await rows(
        env,
        owner ? "SELECT id,kind,actor,target,ref,created_at FROM operations WHERE track=? ORDER BY created_at DESC LIMIT 100"
          : "SELECT id,kind,actor,target,ref,created_at FROM operations WHERE track=? AND kind IN ('approve','reject','views','parent_approve','parent_reject') ORDER BY created_at DESC LIMIT 100",adminTrack,
      ),
      reset_events: owner && adminTrack === "student" ? await rows(
        env,
        "SELECT * FROM reset_events ORDER BY due_at DESC LIMIT 20",
      ) : [],
      totals: owner ? await first(
        env,
        adminTrack === "parent" ? "SELECT count(*) AS users,sum(w.points) AS points,sum(w.accepted) AS accepted,0 AS views,(SELECT count(*) FROM submissions WHERE track='parent' AND status='pending') AS pending FROM users u JOIN parent_wallets w ON w.user_id=u.id WHERE u.track='parent'" : "SELECT count(*) AS users,sum(points) AS points,sum(accepted) AS accepted,sum(views) AS views FROM users WHERE track='student'",
      ) : { users: 0, points: 0, accepted: 0, views: 0 },
    });
  }
  if (method === "GET" && path === "/api/admin/access") {
    if (!user.owner) fail("Назначать доступы может только владелец.",403);
    const query = textField(url.searchParams.get("q") || "", "Поиск", 100,0).replace(/^@/,"");
    const offset = integer(Number(url.searchParams.get("offset") || 0),"Страница",0,1000000);
    const pattern = "%" + query.replace(/[\\%_]/g,"\\$&") + "%";
    const numeric = /^\d+$/.test(query);
    const condition = !query ? "1=1" : numeric ? "id=?" : "username LIKE ? ESCAPE '\\'";
    const users = await rows(env,
      "SELECT id,name,username,role,can_manage,access_version,track FROM users WHERE "+condition+" ORDER BY created_at DESC,id DESC LIMIT 41 OFFSET ?",
      ...(!query ? [] : [numeric ? query : pattern]),offset);
    const audit = await rows(env,"SELECT id,actor,target,data,created_at FROM operations WHERE kind='role_change' ORDER BY created_at DESC,id DESC LIMIT 20");
    return json({ users: users.slice(0,40).map(row=>({...row,owner:row.id===env.OWNER_TELEGRAM_ID})),has_more:users.length>40,offset,audit });
  }
  if (method === "POST" && path === "/api/admin/catalog-image") {
    admin(user,true);
    const bytes=await boundedBytes(request,1048576),mime=request.headers.get("Content-Type") || "";
    const png=bytes.length>8 && [137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v);
    const jpeg=bytes.length>3 && bytes[0]===255 && bytes[1]===216 && bytes[2]===255;
    const webp=bytes.length>12 && new TextDecoder().decode(bytes.slice(0,4))==="RIFF" && new TextDecoder().decode(bytes.slice(8,12))==="WEBP";
    if(!(mime==="image/png"&&png || mime==="image/jpeg"&&jpeg || mime==="image/webp"&&webp)) fail("Выберите PNG, JPEG или WebP до 1 МБ.");
    const id = keyFor(request);
    const change = await statement(env,`INSERT INTO catalog_images(id,actor,track,mime,bytes)
      SELECT ?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM catalog_images WHERE id=?)
      AND (SELECT count(*) FROM catalog_images WHERE actor=? AND created_at>=strftime('%Y-%m-%dT00:00:00.000Z','now'))<100`,
      id,user.id,adminTrack,mime,bytes.buffer,id,user.id).run();
    if (!change.meta.changes) {
      const saved = await first(env,"SELECT actor,track FROM catalog_images WHERE id=?",id);
      if (!saved) return fail("На сегодня достаточно загрузок. Попробуйте завтра.",429);
      if (saved?.actor !== user.id || saved.track !== adminTrack) fail("Выберите фото заново.",409);
    }
    return json({id});
  }
  if (method === "GET" && path === "/api/admin/activity") {
    const list = url.searchParams.get("list");
    if (list !== "submissions" && list !== "orders") fail("Выберите список.");
    if (list === "orders") admin(user,true);
    const status = url.searchParams.get("status") || "all";
    const filterViews = list === "submissions" && adminTrack === "student" && status === "views";
    const statuses = list === "orders" ? ["pending","processing","delivered","cancelled"] : ["pending","approved","rejected"];
    if (status !== "all" && !filterViews && !statuses.includes(status)) fail("Выберите статус.");
    const offset = integer(Number(url.searchParams.get("offset") || 0),"Страница",0,1000000);
    const direction = url.searchParams.get("order") === "oldest" ? "ASC" : "DESC";
    const condition = filterViews
      ? "AND s.status='approved' AND s.views IS NULL AND s.payout_due_at<=strftime('%Y-%m-%dT%H:%M:%fZ','now')"
      : "AND (?='all' OR s.status=?)";
    const entries = await rows(env, `SELECT s.*,u.name AS user_name FROM ${list} s JOIN users u ON u.id=s.user_id
      WHERE s.track=? ${condition} ORDER BY s.created_at ${direction},s.id ${direction} LIMIT 51 OFFSET ?`,
      adminTrack,...(filterViews ? [] : [status,status]),offset);
    return json({ entries:entries.slice(0,50), has_more:entries.length>50 });
  }
  if (method === "GET" && path === "/api/admin/participants") {
    admin(user, true);
    const scope = url.searchParams.get("scope") || adminTrack;
    if (!["all", "student", "parent"].includes(scope)) fail("Выберите список участников.");
    const q = textField(url.searchParams.get("q") || "", "Имя", 100, 0);
    const after = textField(url.searchParams.get("after") || "", "Страница", 40, 0);
    const list = await rows(env, `SELECT u.id,u.name,u.username,u.track,u.track_chosen,u.created_at,
      CASE WHEN u.track='parent' THEN coalesce(w.points,0) ELSE u.points END AS points,
      CASE WHEN u.track='parent' THEN coalesce(w.accepted,0) ELSE u.accepted END AS accepted,
      CASE WHEN u.track='student' THEN u.views END AS views,
      CASE WHEN u.track='student' THEN u.top_at END AS top_at,
      CASE WHEN u.track='student' THEN u.free_spins END AS free_spins
      FROM users u LEFT JOIN parent_wallets w ON w.user_id=u.id
      WHERE u.id>? AND (?='all' OR (u.track=? AND (u.track_chosen=1 OR ?=1))) AND (?='' OR instr(u.name_search,?)>0)
      ORDER BY u.id LIMIT 101`,after,scope,scope,url.searchParams.get("include_unselected") === "1" ? 1 : 0,q,q.toLowerCase());
    return json({ users:list.slice(0,100), next:list.length>100 ? list[99].id : null });
  }
  if (method === "GET" && path === "/api/admin/audit") {
    const category = url.searchParams.get("category") || "all";
    if (category !== "all" && !auditCategories.some(([key]) => key === category)) fail("Выберите категорию журнала.");
    const offset = integer(Number(url.searchParams.get("offset") || 0),"Страница",0,1000000);
    const manager = canManage(user);
    const kinds = Object.entries(auditActions)
      .filter(([, [group]]) => (category === "all" || category === group) && (manager || group === "review"))
      .flatMap(([kind]) => [kind,"parent_"+kind]);
    const allActions = manager && category === "all";
    const list = await rows(env, `SELECT o.id,o.kind,o.actor,o.target,o.created_at,
      a.name AS actor_name,u.name AS target_name,
      coalesce(s.mission_title,m.title,o2.product_name,p.name) AS subject
      FROM operations o LEFT JOIN users a ON a.id=o.actor LEFT JOIN users u ON u.id=o.target
      LEFT JOIN submissions s ON s.id=o.ref AND s.track=o.track AND o.kind IN ('approve','reject','views','parent_approve','parent_reject','parent_reach_bonus')
      LEFT JOIN missions m ON m.id=o.ref AND m.track=o.track AND o.kind IN ('mission_update','parent_mission_update','mission_archive','parent_mission_archive')
      LEFT JOIN orders o2 ON o2.id=CASE WHEN o.kind IN ('redeem','parent_redeem') THEN o.id ELSE o.ref END AND o2.track=o.track AND o.kind IN ('redeem','parent_redeem','order_update','parent_order_update','cancel_order','parent_cancel_order')
      LEFT JOIN products p ON p.id=o.ref AND p.track=o.track AND o.kind IN ('product_update','parent_product_update')
      WHERE o.track=? AND (?=1 OR o.kind IN (SELECT value FROM json_each(?)))
      ORDER BY o.created_at DESC,o.id DESC LIMIT 51 OFFSET ?`,adminTrack,allActions ? 1 : 0,JSON.stringify(kinds),offset);
    return json({ operations:list.slice(0,50), has_more:list.length>50 });
  }
  if(method === "GET" && path === "/api/admin/mission-participants") {
    admin(user,true);
    const id=textField(url.searchParams.get("id"),"Миссия",80),offset=integer(Number(url.searchParams.get("offset") || 0),"Страница",0,1000000);
    const mission=await first(env,"SELECT id,title FROM missions WHERE id=? AND track=?",id,adminTrack);
    if(!mission) fail("Миссия не найдена.",404);
    if (url.searchParams.has("after")) {
      const after = textField(url.searchParams.get("after") || "", "Страница", 80, 0);
      const exported = await rows(env, `SELECT s.id,s.user_id,u.name,u.username,s.status,s.created_at,
        s.base*s.base_paid+s.views_bonus AS awarded,s.reach_count
        FROM submissions s JOIN users u ON u.id=s.user_id WHERE s.mission_id=? AND s.track=? AND s.id>?
        ORDER BY s.id LIMIT 101`,id,adminTrack,after);
      return json({ mission, submissions:exported.slice(0,100), next:exported.length>100 ? exported[99].id : null });
    }
    const list=await rows(env,"SELECT s.id,s.user_id,u.name,u.username,s.status,s.created_at FROM submissions s JOIN users u ON u.id=s.user_id WHERE s.mission_id=? AND s.track=? ORDER BY s.created_at DESC,s.id LIMIT 51 OFFSET ?",id,adminTrack,offset);
    return json({mission,submissions:list.slice(0,50),has_more:list.length>50});
  }
  const b = await body(request);
  if (method === "POST" && path === "/api/admin/access") {
    if (!user.owner) fail("Назначать доступы может только владелец.",403);
    const target = textField(b.user_id,"Telegram ID",32);
    if (target === env.OWNER_TELEGRAM_ID) fail("Доступ владельца защищён и не меняется через админку.",403);
    if (!["member","moderator","admin"].includes(b.access)) fail("Выберите уровень доступа.");
    const current = await first(env,"SELECT role,can_manage,access_version FROM users WHERE id=?",target);
    if (!current) fail("Участник не найден. Попросите его сначала открыть Mini App.",404);
    const saved = await first(env,"SELECT * FROM operations WHERE id=?",keyFor(request));
    if (saved && JSON.parse(saved.data).access !== b.access) fail("Ключ уже использован для другого изменения доступа.",409);
    const previous = current!.role === "admin" && current!.can_manage ? "admin" : current!.role === "member" ? "member" : "moderator";
    return json(await operation(env,request,user,"role_change",target,"access",{
      access:b.access,previous,owner_id:env.OWNER_TELEGRAM_ID,
      expected_version:integer(b.expected_version,"Версия доступа",1,1000000000),
      reason:textField(b.reason,"Причина",1000,3),
    },"student"));
  }
  if (method === "POST" && path === "/api/admin/review") {
    const submission = await first(
      env,
      "SELECT * FROM submissions WHERE id=? AND track=?",
      String(b.id),adminTrack,
    );
    if (!submission) fail("Не удалось найти отправленное решение. Попробуйте обновить страницу.", 404);
    if (!user.owner && submission!.user_id === user.id)
      fail("Попросите другого администратора проверить результат Вашего участия.", 403);
    const config = await settings(env,adminTrack);
    if (!["approve", "reject"].includes(b.action))
      fail("Некорректное действие.");
    return json(
      await operation(
        env,
        request,
        user,
        b.action,
        submission!.user_id,
        submission!.id,
        b.action === "approve"
          ? {
              free_spins: config.free_spins_per_video,
              referral_bonus: config.referral_bonus,
              referral_enabled: config.referral_enabled ? 1 : 0,
            }
          : { reason: textField(b.reason, "Причина отказа", 1000) },
      ),
    );
  }
  if (method === "POST" && path === "/api/admin/views") {
    if (adminTrack !== "student") fail("В родительском треке нет бонусов за просмотры.",403);
    const submission = await first(
      env,
      "SELECT * FROM submissions WHERE id=? AND track='student'",
      String(b.id),
    );
    if (!submission) fail("Не удалось найти отправленное решение. Попробуйте обновить страницу.", 404);
    if (!user.owner && submission!.user_id === user.id)
      fail("Попросите другого администратора проверить результат Вашего участия.", 403);
    const sampled = new Date(String(b.sampled_at));
    if (
      !Number.isFinite(sampled.getTime()) ||
      sampled.getTime() > Date.now() ||
      sampled.getTime() < new Date(submission!.published_at).getTime() ||
      sampled.getTime() > new Date(submission!.due_at).getTime()
    )
      fail("Укажите время снимка в пределах первых 14 дней публикации.");
    return json(
      await operation(
        env,
        request,
        user,
        "views",
        submission!.user_id,
        submission!.id,
        {
          views: integer(b.views, "Просмотры", 0, 1_000_000_000),
          evidence: textField(b.evidence, "Подтверждение просмотров", 2000, 5),
          sampled_at: sampled.toISOString(),
        },
      ),
    );
  }
  admin(user, true);
  if(method === "POST" && path === "/api/admin/mission-archive") {
    return json(await operation(env,request,user,"mission_archive",user.id,textField(b.id,"Миссия",80),{version:integer(b.version,"Версия",1,1000000000)}));
  }
  if(method === "POST" && path === "/api/admin/notification-template") {
    return json(await operation(env,request,user,"template_update",user.id,textField(b.event,"Событие",40),{version:integer(b.version,"Версия",1,1000000000),body:textField(b.body,"Текст уведомления",2000,0)}));
  }
  if(method === "POST" && path === "/api/admin/broadcast") {
    if(b.confirmed!==true) fail("Проверьте текст и подтвердите отправку.");
    if(!["student","parent","all"].includes(b.audience)) fail("Выберите получателей.");
    return json(await operation(env,request,user,"broadcast",user.id,"broadcast",{audience:b.audience,text:textField(b.text,"Текст рассылки",3500)}));
  }
  if (method === "POST" && path === "/api/admin/reach-bonus") {
    if (adminTrack !== "parent") fail("Бонус доступен только для родительских миссий.",403);
    const submission = await first(env,"SELECT * FROM submissions WHERE id=? AND track='parent'",String(b.id));
    if (!submission) fail("Участие в миссии не найдено.",404);
    if (!user.owner && submission!.user_id === user.id) fail("Попросите другого администратора подвести итоги Вашего участия.",403);
    const reachCount = submission!.reach_table ? integer(b.reach_count,"Количество охватов",0,1000000000) : null;
    const amount = reachCount === null ? integer(b.amount,"Бонус за охваты",0,1000000) : reachBonus(reachCount, {
      bonus1:submission!.bonus1, bonus2:submission!.bonus2, bonus3:submission!.bonus3,
    });
    return json(await operation(env,request,user,"reach_bonus",submission!.user_id,submission!.id,{
      amount, reach_count:reachCount, evidence:textField(b.evidence,"Итоги проверки охватов",2000,5),
    }));
  }
  if (method === "POST" && path === "/api/admin/track") {
    const target = textField(b.user_id,"Участник",40), track = trackValue(b.track);
    const current = await first(env,"SELECT track FROM users WHERE id=?",target);
    if (!current) fail("Участник не найден.",404);
    return json(await operation(env,request,user,"track_change",target,"track",{track,expected_track:trackValue(b.expected_track),reason:textField(b.reason,"Причина смены",1000,3)},adminTrack));
  }
  if (method === "POST" && path === "/api/admin/missions") {
    const key = keyFor(request);
    const id = b.id ? textField(b.id, "ID", 80) : key;
    const old = await first(env,"SELECT track,archived_at,version FROM missions WHERE id=?",id);
    if (old && old.track !== adminTrack) fail("Миссия относится к другому треку.",409);
    if(old?.archived_at) fail("Миссия завершена. Создайте новую, чтобы пригласить участников.",409);
    const deadline=b.deadline ? new Date(String(b.deadline)) : null;
    if(deadline && !Number.isFinite(deadline.getTime())) fail("Проверьте дату завершения миссии.");
    const proof = adminTrack === "student" ? "link" : b.proof_type || "fact";
    if (!["link","fact","screenshot"].includes(proof)) fail("Выберите подтверждение выполнения.");
    let platforms: any;
    try { platforms = b.platforms === undefined ? [] : typeof b.platforms === "string" ? JSON.parse(b.platforms) : b.platforms; }
    catch { fail("Проверьте платформы миссии."); }
    if (!Array.isArray(platforms) || platforms.some((p: any) => !publicationPlatforms.includes(p))) fail("Проверьте платформы миссии.");
    if (!["simple", "complex"].includes(b.difficulty))
      fail("Выберите сложность.");
    const usesReachTable = adminTrack === "parent" && b.reach_enabled && b.reach_table;
    const bonus = (key: string) => adminTrack === "student" || usesReachTable ? integer(b[key], "Баллы за охваты / просмотры") : 0;
    const version = b.version === undefined ? (old?.version || 0) : integer(b.version,"Версия",0,1000000000);
    const write = statement(
        env,
        `INSERT INTO missions(id,title,description,difficulty,base,bonus1,bonus2,bonus3,active,position,track,proof_type,platforms,reach_enabled,reach_terms,deadline,reach_table) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM operations WHERE id=?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,description=excluded.description,difficulty=excluded.difficulty,base=excluded.base,bonus1=excluded.bonus1,bonus2=excluded.bonus2,bonus3=excluded.bonus3,active=excluded.active,position=excluded.position,proof_type=excluded.proof_type,platforms=excluded.platforms,reach_enabled=excluded.reach_enabled,reach_terms=excluded.reach_terms,deadline=excluded.deadline,reach_table=excluded.reach_table,version=missions.version+1
          WHERE missions.track=excluded.track AND missions.archived_at IS NULL AND missions.version=?`,
        id,
        textField(b.title, "Название", 150),
        textField(b.description, "Описание", 12000),
        b.difficulty,
        integer(b.base, "Награда"),
        bonus("bonus1"),
        bonus("bonus2"),
        bonus("bonus3"),
        b.active ? 1 : 0,
        integer(b.position, "Порядок", 0, 1000),
        adminTrack,proof,JSON.stringify(platforms),
        adminTrack === "parent" && b.reach_enabled ? 1 : 0,
        adminTrack === "parent" && b.reach_enabled ? textField(b.reach_terms || "","Условия бонуса за охваты",4000,usesReachTable ? 0 : 5) : "",
        deadline?.toISOString() || null,
        usesReachTable ? 1 : 0,
        key,version,
    );
    return saveCatalogEntry(env,user,key,"mission_update",id,adminTrack,write,
      "Миссия изменилась. Обновите список и откройте её заново.");
  }
  if (method === "POST" && path === "/api/admin/products") {
    const key = keyFor(request);
    const id = b.id ? textField(b.id, "ID", 80) : key;
    const old = await first(env,"SELECT track FROM products WHERE id=?",id);
    if (old && old.track !== adminTrack) fail("Подарок относится к другому треку.",409);
    if (!["certificate", "tech"].includes(b.category))
      fail("Выберите категорию.");
    const kind=b.kind || b.category;
    if(!["certificate","tech","merch","foxies","promo","other"].includes(kind)) fail("Выберите тип подарка.");
    const imageId=b.image_id ? textField(b.image_id,"Фото",80) : null;
    if(imageId && !await first(env,"SELECT id FROM catalog_images WHERE id=? AND track=?",imageId,adminTrack)) fail("Фото относится к другому разделу.");
    const write = statement(
        env,
        `INSERT INTO products(id,name,description,category,price,stock,min_videos,requires_top,active,track,kind,image_id) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM operations WHERE id=?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,description=excluded.description,category=excluded.category,price=excluded.price,stock=excluded.stock,min_videos=excluded.min_videos,requires_top=excluded.requires_top,active=excluded.active,kind=excluded.kind,image_id=excluded.image_id,version=products.version+1 WHERE products.track=excluded.track AND products.version=?`,
        id,
        textField(b.name, "Название", 150),
        textField(b.description || "", "Описание", 2000, 0),
        b.category,
        integer(b.price, "Цена", 1),
        integer(b.stock, "Остаток"),
        integer(b.min_videos, "Минимум роликов", 0, 1000),
        adminTrack === "student" && b.requires_top ? 1 : 0,
        b.active ? 1 : 0,
        adminTrack,kind,imageId,
        key,integer(b.version ?? 0,"Версия",0,1000000000),
    );
    return saveCatalogEntry(env,user,key,"product_update",id,adminTrack,write,
      "Подарок изменился, возможно оформлен обмен. Обновите список и повторите правку.");
  }
  if (method === "POST" && path === "/api/admin/settings") {
    let chat: string | undefined;
    if (b.support_chat_url !== undefined) {
      const input = textField(b.support_chat_url, "Чат помощи", 300, 0);
      try {
        chat = supportChatUrl(input);
      } catch (error) {
        fail((error as Error).message);
      }
    }
    const config = {
      weekly_limit: adminTrack === "parent" ? 0 : integer(b.weekly_limit, "Лимит роликов", 1, 100),
      top_videos: integer(b.top_videos, "Ролики для статуса", 1, 10000),
      top_views: integer(b.top_views, "Просмотры для статуса", 1, 1e9),
      referral_bonus: integer(b.referral_bonus, "За друга"),
      spin_cost: integer(b.spin_cost, "Стоимость вращения", 1),
      free_spins_per_video: adminTrack === "parent" ? 0 : integer(
        b.free_spins_per_video,
        "Вращения за ролик",
        0,
        100,
      ),
      wheel_enabled: adminTrack === "student" && Boolean(b.wheel_enabled),
      referral_enabled: adminTrack === "student" && Boolean(b.referral_enabled),
      wheel_prizes: validatePrizes(b.wheel_prizes),
      notice: textField(b.notice || "", "Объявление", 1000, 0),
      ...(chat !== undefined && { support_chat_url: chat }),
    };
    await operation(env, request, user, "settings_update", user.id, "settings", {
      config, expected_version: integer(b.version, "Версия настроек", 1, 1e9),
    });
    return json({ ok: true });
  }
  if (method === "POST" && path === "/api/admin/adjust") {
    if (
      !(await first(env, "SELECT id FROM users WHERE id=? AND track=?", String(b.user_id),adminTrack))
    )
      fail("Участник не найден.", 404);
    if(adminTrack === "parent" && b.currency !== "points") fail("Для родителей доступны только баллы.");
    if (!["points", "bonuses", "free_spins"].includes(b.currency))
      fail("Неизвестная валюта.");
    return json(
      await operation(
        env,
        request,
        user,
        "adjust",
        String(b.user_id),
        "manual",
        {
          amount: integer(b.amount, "Сумма", -100000, 100000),
          currency: b.currency === "bonuses" ? "points" : b.currency,
          reason: textField(b.reason, "Причина", 1000, 3),
        },
      ),
    );
  }
  if (method === "POST" && path === "/api/admin/orders") {
    const order = await first(
      env,
      "SELECT * FROM orders WHERE id=? AND track=?",
      String(b.id),adminTrack,
    );
    if (!order) fail("Обмен не найден.", 404);
    if (b.status === "cancelled")
      return json(
        await operation(
          env,
          request,
          user,
          "cancel_order",
          order!.user_id,
          order!.id,
          {},
        ),
      );
    if (!["processing", "delivered"].includes(b.status))
      fail("Некорректный статус.");
    const delivery = textField(
      b.delivery || "",
      "Информация о выдаче",
      2000,
      b.status === "delivered" ? 3 : 0,
    );
    await operation(env, request, user, "order_update", order!.user_id, order!.id, {
      status: b.status, delivery,
    });
    return json({ ok: true });
  }
  if (method === "POST" && path === "/api/admin/resets") {
    if (adminTrack !== "student") fail("Периоды техники доступны только ученическому треку.",403);
    const key = keyFor(request);
    async function existingSchedule() {
      const entry = await first(env,"SELECT actor,kind,ref,track FROM operations WHERE id=?",key);
      if (!entry) return null;
      if (entry.actor !== user.id || entry.kind !== "reset_schedule" || entry.track !== "student")
        return fail("Этот ключ уже использован для другой операции.",409);
      return json({ id:entry.ref });
    }
    const saved = await existingSchedule();
    if (saved) return saved;
    const due = new Date(String(b.due_at));
    if (
      !Number.isFinite(due.getTime()) ||
      due.getTime() < Date.now() + 120 * 3600_000
    )
      fail(
        "Предупреждение должно появиться минимум за 120 часов до обнуления.",
      );
    const restock: Row = {};
    for (const [id, count] of Object.entries(b.restock || {})) {
      if (
        !(await first(
          env,
          "SELECT id FROM products WHERE id=? AND category='tech' AND track='student'",
          id,
        ))
      )
        fail("Пополнять можно только существующую технику.");
      restock[id] = integer(count, "Пополнение");
    }
    const id = key, announced = new Date().toISOString();
    await env.DB.batch([
      statement(
        env,
        "INSERT INTO reset_events(id,due_at,announced_at,restock) VALUES(?,?,?,?)",
        id,
        due.toISOString(),
        announced,
        JSON.stringify(restock),
      ),
      statement(
        env,
        "INSERT INTO notifications(user_id,text) SELECT id,? FROM users WHERE track='student'",
        `Баллы для маркета будут обнулены ${due.toLocaleString("ru-RU", { timeZone: "Europe/Moscow" })} МСК. Успейте обменять их. Статус и прогресс сохранятся.`,
      ),
      statement(
        env,
        "INSERT INTO operations(id,kind,actor,target,ref,data) VALUES(?,?,?,?,?,?)",
        key,
        "reset_schedule",
        user.id,
        user.id,
        id,
        JSON.stringify({ due_at: due.toISOString(), restock }),
      ),
    ]).catch(async (error) => {
      if (!await existingSchedule()) throw error;
    });
    return json({ id });
  }
  if (method === "POST" && path === "/api/admin/resets/cancel") {
    if (adminTrack !== "student") fail("Периоды техники доступны только ученическому треку.",403);
    await operation(env, request, user, "reset_cancel", user.id, textField(b.id, "Обнуление", 80), { atomic: 1 });
    return json({ ok: true });
  }
  return fail("Не найдено.", 404);
}
export async function scheduled(env: Env) {
  await statement(env,"DELETE FROM attachments WHERE created_at<strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 day') AND id NOT IN(SELECT attachment_id FROM submissions WHERE attachment_id IS NOT NULL)").run();
  const owner =
    env.OWNER_TELEGRAM_ID &&
    (await first(
      env,
      "SELECT id FROM users WHERE id=?",
      env.OWNER_TELEGRAM_ID,
    ));
  if (owner)
    for (const reset of await rows(
      env,
      "SELECT id FROM reset_events WHERE status='scheduled' AND due_at<=?",
      new Date().toISOString(),
    )) {
      try {
        await statement(
          env,
          "INSERT INTO operations(id,kind,actor,target,ref,data) VALUES(?,?,?,?,?,?)",
          "system:reset:" + reset.id,
          "reset",
          owner.id,
          owner.id,
          reset.id,
          "{}",
        ).run();
      } catch (error) {
        console.error(
          "Reset task failed",
          error instanceof Error ? error.name : "unknown",
        );
      }
    }
  if (!env.BOT_TOKEN) return;
  const pending = await rows(
    env,
    "SELECT id FROM notifications WHERE sent_at IS NULL AND attempts<6 AND next_attempt_at<=? AND (lease_until IS NULL OR lease_until<=?) ORDER BY id LIMIT 20",
    new Date().toISOString(), new Date().toISOString(),
  );
  for (const candidate of pending) {
    const token = crypto.randomUUID();
    const now = new Date().toISOString();
    const message = await first(env,
      "UPDATE notifications SET lease_token=?,lease_until=? WHERE id=? AND sent_at IS NULL AND attempts<6 AND next_attempt_at<=? AND (lease_until IS NULL OR lease_until<=?) RETURNING *",
      token, new Date(Date.now() + 60000).toISOString(), candidate.id, now, now);
    if (!message) continue;
    try {
      const response = await (env.telegramFetch ?? fetch)(
        `https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`,
        {
          method: "POST",
          signal: AbortSignal.timeout(10000),
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: message.user_id,
            text: String(message.text).slice(0,4000).replace(/[\uD800-\uDBFF]$/,""),
          }),
        },
      );
      const result = (await response.json()) as {
        ok: boolean;
        error_code?: number;
        parameters?: { retry_after?: number };
      };
      if (result.ok)
        await statement(
          env,
          "UPDATE notifications SET sent_at=?,error=NULL,lease_token=NULL,lease_until=NULL WHERE id=? AND lease_token=?",
          new Date().toISOString(),
          message.id,
          token,
        ).run();
      else
        await statement(
          env,
          "UPDATE notifications SET attempts=attempts+?,error=?,next_attempt_at=?,lease_token=NULL,lease_until=NULL WHERE id=? AND lease_token=?",
          result.error_code === 403 ? 6 : 1,
          String(result.error_code || "send_failed"),
          new Date(
            Date.now() + (result.parameters?.retry_after || 300) * 1000,
          ).toISOString(),
          message.id,
          token,
        ).run();
    } catch {
      await statement(
        env,
        "UPDATE notifications SET attempts=attempts+1,error='network',next_attempt_at=?,lease_token=NULL,lease_until=NULL WHERE id=? AND lease_token=?",
        new Date(Date.now() + 300000).toISOString(),
        message.id,
        token,
      ).run();
    }
  }
}
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return secureResponse(new URL(request.url).pathname.startsWith("/api/")
        ? await api(request, env) : await env.ASSETS.fetch(request));
    } catch (error) {
      if (error instanceof HttpError)
        return json({ error: error.message }, error.status);
      const message = error instanceof Error ? error.message : "";
      const known: [string, string][] = [
        ["REACH_NOT_DUE_OR_SETTLED", "Бонус за охваты можно добавить один раз после принятия решения и через 14 дней после его отправки."],
        ["REACH_INVALID", "Проверьте количество баллов и опишите итоги проверки охватов."],
        ["MISSION_CLOSED", "Эта миссия уже завершилась. Выберите другую активность — будем рады Вашему участию!"],
        ["PARENT_WHEEL_DISABLED", "Колесо недоступно для родительского профиля."],
        ["TEMPLATE_CHANGED", "Текст уведомления уже изменён. Обновите список."],
        ["ACCESS_CHANGED", "Доступ уже изменён. Обновите список и повторите действие."],
        ["OWNER_ACCESS_PROTECTED", "Доступ владельца защищён."],
        ["ACCESS_INVALID", "Недопустимый уровень доступа."],
        ["TRACK_CHANGED", "Ваш профиль участника обновился. Пожалуйста, откройте приложение заново."],
        ["TRACK_IMMUTABLE", "Нельзя переносить миссию или подарок между треками. Создайте отдельную карточку."],
        ["MISSION_ALREADY_SUBMITTED", "Вы уже отправляли решение на эту миссию. Поучаствуйте в других активностях!"],
        ["parent_mission_once", "Вы уже отправляли решение на эту миссию. Поучаствуйте в других активностях!"],
        ["submissions.user_id, submissions.mission_id", "Вы уже отправляли решение на эту миссию. Поучаствуйте в других активностях!"],
        ["ATTACHMENT_INVALID", "Скриншот недоступен или принадлежит другому участнику."],
        ["ATTACHMENT_REQUIRED", "Для этого задания нужен скриншот."],
        ["ORDER_CLOSED", "Обмен уже закрыт. Обновите список."],
        ["RESET_CLOSED", "Обнуление уже завершено или отменено. Обновите список."],
        ["SETTINGS_CHANGED", "Настройки уже изменились. Обновите страницу перед сохранением."],
        ["MISSION_CHANGED", "Миссия изменилась. Откройте её ещё раз."],
        ["BEFORE_MISSION_START", "Этот ролик опубликован до старта миссии. Выберите более новый ролик."],
        ["WEEKLY_LIMIT", "Недельный лимит роликов уже исчерпан."],
        ["video_key", "Этот ролик уже отправлен."],
        ["ALREADY_REVIEWED", "Заявка уже проверена. Обновите список."],
        [
          "VIEWS_NOT_DUE_OR_SETTLED",
          "Баллы за этот ролик можно добавить один раз после его принятия и через 14 дней после отправки.",
        ],
        ["VIEWS_EVIDENCE_WINDOW", "Снимок просмотров должен относиться к первым 14 дням после публикации."],
        ["PRICE_CHANGED", "Цена подарка изменилась. Обновите каталог и подтвердите новую цену."],
        [
          "REDEEM_UNAVAILABLE",
          "Обмен недоступен: проверьте баланс, условия и наличие подарка.",
        ],
        ["SPIN_BALANCE", "Недостаточно баллов или бесплатных вращений."],
        ["WHEEL_CHANGED", "Настройки колеса изменились. Обновите страницу."],
        ["one_reset", "Обнуление уже запланировано."],
        ["reset_events.status", "Обнуление уже запланировано."],
        [
          "CHECK constraint failed",
          "Операция нарушает ограничения баланса или настроек.",
        ],
      ];
      for (const [match, explanation] of known)
        if (message.includes(match)) return json({ error: explanation }, 409);
      if (
        message.startsWith("Нужна") ||
        message.startsWith("Вставьте") ||
        message.startsWith("Сумма вероятностей") ||
        message.startsWith("Призы:") ||
        message.startsWith("Объедините") ||
        message.startsWith("Укажите от")
      )
        return json({ error: message }, 400);
      console.error(
        "Request failed",
        error instanceof Error ? error.name : "unknown",
      );
      return json(
        { error: "Не удалось выполнить запрос. Повторите позже." },
        500,
      );
    }
  },
  async scheduled(
    _controller: ScheduledController,
    env: Env,
    context: ExecutionContext,
  ) {
    context.waitUntil(scheduled(env));
  },
};
