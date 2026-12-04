import { verifyTelegram } from "./auth";
import { HttpError, readJsonBody as body, secureResponse } from "./security";
import {
  videoIdentity,
  weekKey,
  validatePrizes,
  selectPrize,
  randomSample,
  supportChatUrl,
} from "./domain";

interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  BOT_TOKEN?: string;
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
const settings = async (env: Env) => {
  const row = (await first(env, "SELECT * FROM settings WHERE id=1"))!;
  return { support_chat_url: "", ...JSON.parse(row.data), version: row.version };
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
  return {
    ...current,
    role: user.id === env.OWNER_TELEGRAM_ID ? "admin" : current.role,
    owner: user.id === env.OWNER_TELEGRAM_ID,
  };
}
function admin(user: Row, owner = false) {
  if (owner ? !user.owner : !["admin", "moderator"].includes(user.role))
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
) {
  const id = keyFor(request);
  const existing = await first(env, "SELECT * FROM operations WHERE id=?", id);
  if (existing) {
    if (
      existing.actor !== user.id ||
      existing.kind !== kind ||
      existing.target !== target ||
      existing.ref !== ref
    )
      fail("Этот ключ уже использован для другой операции.", 409);
    return { id, ...JSON.parse(existing.data) };
  }
  try {
    await statement(
      env,
      "INSERT INTO operations(id,kind,actor,target,ref,data) VALUES(?,?,?,?,?,?)",
      id,
      kind,
      user.id,
      target,
      ref,
      JSON.stringify(data),
    ).run();
  } catch (error) {
    // Concurrent identical retries can lose the insert race; return the committed result.
    const saved = await first(env, "SELECT * FROM operations WHERE id=?", id);
    if (
      saved &&
      saved.actor === user.id &&
      saved.kind === kind &&
      saved.target === target &&
      saved.ref === ref
    )
      return { id, ...JSON.parse(saved.data) };
    throw error;
  }
  return { id, ...data };
}
async function publicData(env: Env) {
  return {
    missions: await rows(
      env,
      "SELECT * FROM missions WHERE active=1 ORDER BY position,id",
    ),
    products: await rows(
      env,
      "SELECT * FROM products WHERE active=1 ORDER BY price,id",
    ),
    settings: await settings(env),
    bot_username: env.BOT_USERNAME || "",
    telegram_ready: Boolean(env.BOT_TOKEN),
  };
}
async function me(env: Env, user: Row) {
  return {
    user,
    video_counts: await first(env,
      "SELECT count(CASE WHEN status='pending' THEN 1 END) AS pending, count(CASE WHEN status='rejected' THEN 1 END) AS rejected FROM submissions WHERE user_id=?",
      user.id,
    ),
    submissions: await rows(
      env,
      "SELECT * FROM submissions WHERE user_id=? ORDER BY created_at DESC LIMIT 100",
      user.id,
    ),
    orders: await rows(
      env,
      "SELECT * FROM orders WHERE user_id=? ORDER BY created_at DESC LIMIT 100",
      user.id,
    ),
    ledger: await rows(
      env,
      "SELECT * FROM ledger WHERE user_id=? ORDER BY id DESC LIMIT 100",
      user.id,
    ),
    referrals: await first(
      env,
      "SELECT count(*) AS count FROM referrals WHERE inviter=?",
      user.id,
    ),
    reset: await first(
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
    return json(await publicData(env));
  if (method === "GET" && path === "/api/health")
    return json({
      ok: Boolean(await first(env, "SELECT id FROM settings WHERE id=1")),
      telegram_ready: Boolean(env.BOT_TOKEN),
    });
  const user = await userFor(request, env);
  if (method === "GET" && path === "/api/me") return json(await me(env, user));
  if (method === "POST" && path === "/api/submissions") {
    const b = await body(request),
      id = keyFor(request),
      normalized = videoIdentity(textField(b.url, "Ссылка", 2000));
    async function alreadySubmitted() {
      const existing = await first(env, "SELECT * FROM submissions WHERE id=?", id);
      if (!existing) return false;
      if (
        existing.user_id !== user.id ||
        existing.video_key.replace(/^tiktok:0+/, "tiktok:") !== normalized.key ||
        existing.mission_id !== b.mission_id
      )
        fail("Ключ заявки уже использован.", 409);
      return true;
    }
    if (await alreadySubmitted()) return json({ id });
    const mission = await first(
      env,
      "SELECT * FROM missions WHERE id=? AND active=1",
      String(b.mission_id),
    );
    if (!mission) fail("Миссия больше не доступна.", 404);
    const published = new Date(String(b.published_at));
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
      "INSERT INTO submissions(id,user_id,mission_id,mission_title,mission_version,base,bonus1,bonus2,bonus3,video_key,url,published_at,week,due_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      id,
      user.id,
      mission!.id,
      mission!.title,
      mission!.version,
      mission!.base,
      mission!.bonus1,
      mission!.bonus2,
      mission!.bonus3,
      normalized.key,
      normalized.url,
      published.toISOString(),
      weekKey(published),
      new Date(published.getTime() + 14 * 86400_000).toISOString(),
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
    const config = await settings(env),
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
  if (method === "GET" && path === "/api/admin/overview") {
    // Reviewers need videos and review history, never certificate codes or wallets.
    const owner = Boolean(user.owner);
    return json({
      ...(await publicData(env)),
      all_missions: await rows(
        env,
        "SELECT * FROM missions ORDER BY position,id",
      ),
      all_products: owner ? await rows(env, "SELECT * FROM products ORDER BY price,id") : [],
      users: owner ? await rows(
        env,
        "SELECT * FROM users ORDER BY created_at DESC LIMIT 200",
      ) : [],
      submissions: await rows(
        env,
        `SELECT s.*, u.name AS user_name FROM submissions s JOIN users u ON u.id=s.user_id
         ORDER BY CASE WHEN s.status='pending' OR (s.status='approved' AND s.views IS NULL AND s.payout_due_at<=strftime('%Y-%m-%dT%H:%M:%fZ','now')) THEN 0 ELSE 1 END,
           CASE WHEN s.status='pending' THEN s.created_at WHEN s.status='approved' AND s.views IS NULL THEN s.payout_due_at END ASC,
           s.created_at DESC LIMIT 200`,
      ),
      orders: owner ? await rows(
        env,
        "SELECT o.*,u.name AS user_name FROM orders o JOIN users u ON u.id=o.user_id ORDER BY o.created_at DESC LIMIT 200",
      ) : [],
      operations: await rows(
        env,
        owner ? "SELECT id,kind,actor,target,ref,created_at FROM operations ORDER BY created_at DESC LIMIT 100"
          : "SELECT id,kind,actor,target,ref,created_at FROM operations WHERE kind IN ('approve','reject','views') ORDER BY created_at DESC LIMIT 100",
      ),
      reset_events: owner ? await rows(
        env,
        "SELECT * FROM reset_events ORDER BY due_at DESC LIMIT 20",
      ) : [],
      totals: owner ? await first(
        env,
        "SELECT count(*) AS users,sum(points) AS points,sum(accepted) AS accepted,sum(views) AS views FROM users",
      ) : { users: 0, points: 0, accepted: 0, views: 0 },
    });
  }
  const b = await body(request);
  if (method === "POST" && path === "/api/admin/review") {
    const submission = await first(
      env,
      "SELECT * FROM submissions WHERE id=?",
      String(b.id),
    );
    if (!submission) fail("Заявка не найдена.", 404);
    if (!user.owner && submission!.user_id === user.id)
      fail("Свою работу должен проверить другой администратор.", 403);
    const config = await settings(env);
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
    const submission = await first(
      env,
      "SELECT * FROM submissions WHERE id=?",
      String(b.id),
    );
    if (!submission) fail("Заявка не найдена.", 404);
    if (!user.owner && submission!.user_id === user.id)
      fail("Свою работу должен проверить другой администратор.", 403);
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
  if (method === "POST" && path === "/api/admin/missions") {
    const id = b.id ? textField(b.id, "ID", 80) : keyFor(request);
    if (!["simple", "complex"].includes(b.difficulty))
      fail("Выберите сложность.");
    await env.DB.batch([
      statement(
        env,
        `INSERT INTO missions(id,title,description,difficulty,base,bonus1,bonus2,bonus3,active,position) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,description=excluded.description,difficulty=excluded.difficulty,base=excluded.base,bonus1=excluded.bonus1,bonus2=excluded.bonus2,bonus3=excluded.bonus3,active=excluded.active,position=excluded.position,version=missions.version+1`,
        id,
        textField(b.title, "Название", 150),
        textField(b.description, "Описание", 12000),
        b.difficulty,
        integer(b.base, "Награда"),
        integer(b.bonus1, "Бонус 500"),
        integer(b.bonus2, "Бонус 2000"),
        integer(b.bonus3, "Бонус 5000"),
        b.active ? 1 : 0,
        integer(b.position, "Порядок", 0, 1000),
      ),
      statement(
        env,
        "INSERT INTO operations(id,kind,actor,target,ref,data) VALUES(?,?,?,?,?,?)",
        crypto.randomUUID(),
        "mission_update",
        user.id,
        user.id,
        id,
        "{}",
      ),
    ]);
    return json({ id });
  }
  if (method === "POST" && path === "/api/admin/products") {
    const id = b.id ? textField(b.id, "ID", 80) : keyFor(request);
    if (!["certificate", "tech"].includes(b.category))
      fail("Выберите категорию.");
    const changes = await env.DB.batch([
      statement(
        env,
        `INSERT INTO products(id,name,description,category,price,stock,min_videos,requires_top,active) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,description=excluded.description,category=excluded.category,price=excluded.price,stock=excluded.stock,min_videos=excluded.min_videos,requires_top=excluded.requires_top,active=excluded.active,version=products.version+1 WHERE products.version=?`,
        id,
        textField(b.name, "Название", 150),
        textField(b.description || "", "Описание", 2000, 0),
        b.category,
        integer(b.price, "Цена", 1),
        integer(b.stock, "Остаток"),
        integer(b.min_videos, "Минимум роликов", 0, 1000),
        b.requires_top ? 1 : 0,
        b.active ? 1 : 0,
        Number(b.version || 0),
      ),
      statement(
        env,
        "INSERT INTO operations(id,kind,actor,target,ref,data) VALUES(?,?,?,?,?,?)",
        crypto.randomUUID(),
        "product_update",
        user.id,
        user.id,
        id,
        "{}",
      ),
    ]);
    if (!changes[0].meta.changes)
      fail(
        "Подарок изменился, возможно оформлен обмен. Обновите список и повторите правку.",
        409,
      );
    return json({ id });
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
      weekly_limit: integer(b.weekly_limit, "Лимит роликов", 1, 100),
      top_videos: integer(b.top_videos, "Ролики для статуса", 1, 10000),
      top_views: integer(b.top_views, "Просмотры для статуса", 1, 1e9),
      referral_bonus: integer(b.referral_bonus, "За друга"),
      spin_cost: integer(b.spin_cost, "Стоимость вращения", 1),
      free_spins_per_video: integer(
        b.free_spins_per_video,
        "Вращения за ролик",
        0,
        100,
      ),
      wheel_enabled: Boolean(b.wheel_enabled),
      referral_enabled: Boolean(b.referral_enabled),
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
      !(await first(env, "SELECT id FROM users WHERE id=?", String(b.user_id)))
    )
      fail("Участник не найден.", 404);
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
      "SELECT * FROM orders WHERE id=?",
      String(b.id),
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
          "SELECT id FROM products WHERE id=? AND category='tech'",
          id,
        ))
      )
        fail("Пополнять можно только существующую технику.");
      restock[id] = integer(count, "Пополнение");
    }
    const id = crypto.randomUUID(),
      announced = new Date().toISOString();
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
        "INSERT INTO notifications(user_id,text) SELECT id,? FROM users",
        `Баллы для маркета будут обнулены ${due.toLocaleString("ru-RU", { timeZone: "Europe/Moscow" })} МСК. Успейте обменять их. Статус и прогресс сохранятся.`,
      ),
      statement(
        env,
        "INSERT INTO operations(id,kind,actor,target,ref,data) VALUES(?,?,?,?,?,?)",
        crypto.randomUUID(),
        "reset_schedule",
        user.id,
        user.id,
        id,
        JSON.stringify({ due_at: due.toISOString(), restock }),
      ),
    ]);
    return json({ id });
  }
  if (method === "POST" && path === "/api/admin/resets/cancel") {
    await operation(env, request, user, "reset_cancel", user.id, textField(b.id, "Обнуление", 80), { atomic: 1 });
    return json({ ok: true });
  }
  return fail("Не найдено.", 404);
}
export async function scheduled(env: Env) {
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
          "reset_" + reset.id,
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
      const response = await fetch(
        `https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`,
        {
          method: "POST",
          signal: AbortSignal.timeout(10000),
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: message.user_id,
            text: message.text,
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
          "Расчёт доступен для принятого ролика через 14 дней после сдачи, один раз.",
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
