import React, { useEffect, useRef, useState } from "react";
import {
  Plus,
  X,
  Check,
  Pencil,
  ExternalLink,
  ShieldCheck,
  Sparkles,
  RefreshCw,
  AlertCircle,
} from "lucide-react";
import { api, date, format, requestKey } from "./api";
import "./admin.css";
import { Attachment, uploadScreenshot, CatalogImagePreview } from "./Attachment";
import { reachBonus } from "../server/program";
import { StatusBadge } from "./StatusBadge";
import { AuditLog, Participants } from "./AdminRecords";
import { Modal } from "./Modal";
import { Communications } from "./Communications";
import { MissionParticipants } from "./MissionParticipants";
import { AccessManager } from "./AccessManager";
type Row = Record<string, any>;
const sections = [
  ["queue", "Ролики"],
  ["missions", "Миссии"],
  ["market", "Маркет"],
  ["orders", "Обмены"],
  ["users", "Участники"],
  ["access", "Доступы"],
  ["wheel", "Колесо"],
  ["settings", "Правила"],
  ["resets", "Периоды"],
  ["messages", "Уведомления и рассылки"],
  ["audit", "Журнал"],
];
const localDate = (value: string) => {
  const d = new Date(value);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
};
function DateOrder({ value, change }: { value: string; change: (value: string) => void }) {
  return <F label="По дате">
    <select value={value} onChange={e => change(e.target.value)}>
      <option value="recent">Сначала новые</option><option value="oldest">Сначала ранние</option>
    </select>
  </F>;
}

function F({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}
function N({
  label,
  name,
  form,
  set,
  min = 0,
  max = 100000,
}: {
  label: string;
  name: string;
  form: Row;
  set: (name: string, value: any) => void;
  min?: number;
  max?: number;
}) {
  return (
    <F label={label}>
      <input
        required
        type="number"
        min={min}
        max={max}
        value={form[name] ?? 0}
        onChange={(e) => set(name, Number(e.target.value))}
      />
    </F>
  );
}
function T({
  label,
  name,
  form,
  set,
}: {
  label: string;
  name: string;
  form: Row;
  set: (name: string, value: any) => void;
}) {
  return (
    <label className="toggle">
      <input
        type="checkbox"
        checked={Boolean(form[name])}
        onChange={(e) => set(name, e.target.checked)}
      />
      {label}
    </label>
  );
}
export function Admin({
  user,
  onError,
  onSuccess,
  refreshPublic,
}: {
  user: Row;
  onError: (e: string) => void;
  onSuccess: (s: string) => void;
  refreshPublic: () => Promise<void>;
}) {
  const [queueOrder, setQueueOrder] = useState("recent");
  const [exchangeOrder, setExchangeOrder] = useState("recent");
  const [exchangeStatus, setExchangeStatus] = useState("all");
  const [activityOffset, setActivityOffset] = useState(0);
  const [activity, setActivity] = useState<Row | null>(null);
  const [activityError, setActivityError] = useState("");
  const [showArchive,setShowArchive] = useState(false);
  const [track,setTrack] = useState("student");
  const parent = track === "parent";
  const loadVersion = useRef(0);
  const [data, setData] = useState<Row | null>(null),
    [section, setSection] = useState("queue"),
    [filter, setFilter] = useState("pending");
  const [modal, setModal] = useState<Row | null>(null),
    [form, setForm] = useState<Row>({}),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [config, setConfig] = useState<Row | null>(null);
  const saveLock = useRef(false);
  const set = (name: string, value: any) =>
    setForm((old) => ({ ...old, [name]: value }));
  const [loadError, setLoadError] = useState("");
  async function load() {
    const version = ++loadVersion.current;
    setLoadError("");
    try {
      const result = await api("/admin/overview",undefined,undefined,undefined,track);
      if (version !== loadVersion.current) return;
      setData(result);
      setConfig(result.settings);
    } catch (e) {
      if (version !== loadVersion.current) return;
      setLoadError((e as Error).message);
      throw e;
    }
  }
  useEffect(() => {
    setData(null);setModal(null);setSection("queue");setActivityOffset(0);setFilter("pending");setShowArchive(false);
    load().catch(() => {});
    return ()=>{loadVersion.current++;};
  }, [track]);
  const activityList = section === "orders" ? "orders" : "submissions";
  const activityStatus = section === "orders" ? exchangeStatus : filter;
  const activityOrder = section === "orders" ? exchangeOrder : queueOrder;
  useEffect(() => {
    setActivity(null);
    setActivityError("");
    if (!data || !["queue", "orders"].includes(section)) return;
    const controller = new AbortController();
    const params = new URLSearchParams({
      list:activityList, status:activityStatus, order:activityOrder, offset:String(activityOffset),
    });
    api("/admin/activity?"+params,undefined,undefined,controller.signal,track)
      .then(result => { if (!controller.signal.aborted) setActivity(result); })
      .catch(e => { if (!controller.signal.aborted) setActivityError(e.message); });
    return () => controller.abort();
  }, [data, track, section, activityList, activityStatus, activityOrder, activityOffset]);
  function edit(type: string, row: Row = {}) {
    setError("");
    setModal({ type, key: requestKey() });
    setForm({ ...row, ...(type === "mission" ? {deadline:row.deadline ? localDate(row.deadline) : ""} : {}), ...(type === "product" ? {kind:row.kind || row.category || "certificate"} : {}) });
  }
  async function save(path: string, payload: Row) {
    if (saveLock.current) return;
    saveLock.current = true;
    setBusy(true);
    setError("");
    try {
      if(path === "products") {
        const {photoFile,...clean}=payload;
        if(photoFile) {
          if(!modal!.uploadKey) modal!.uploadKey=requestKey();
          clean.image_id=await uploadScreenshot(photoFile,modal!.uploadKey,track);
        }
        clean.kind=clean.kind || clean.category;clean.category=clean.kind === "tech" ? "tech" : "certificate";
        payload=clean;
      }
      if(path === "missions") payload={...payload,deadline:payload.deadline ? new Date(payload.deadline).toISOString() : null};
      await api("/admin/" + path, payload, modal?.key,undefined,track);
      setModal(null);
      onSuccess("Изменения сохранены");
      const refreshed = await Promise.allSettled([load(), refreshPublic()]);
      if (refreshed.some(result => result.status === "rejected"))
        setError("Изменения сохранены. Нажмите «Обновить», чтобы увидеть их в списках.");
    } catch (e) {
      setError((e as Error).message);
      onError((e as Error).message);
    } finally {
      saveLock.current = false;
      setBusy(false);
    }
  }
  if (!data || !config)
    return (
      <div className="panel">
        {loadError ? <>
          <p role="alert">{loadError}</p>
          <button onClick={() => load().catch(() => {})}>Повторить загрузку</button>
        </> : <><RefreshCw className="spinner" /> Загружаем управление…</>}
      </div>
    );
  const setConfigField = (name: string, value: any) =>
    setConfig((old) => ({ ...old, [name]: value }));
  const owner = user.owner;
  const manager = owner || user.role === "admin" && user.can_manage;
  const availableSections = sections.filter(([id]) => (id !== "access" || owner) && (!parent || !["resets","wheel"].includes(id)) && (manager || id === "queue" || id === "audit")).map(([id,label])=>[id,parent && id === "queue" ? "Задания" : label]);
  function openSection(id: string) {
    setSection(id);
    setActivityOffset(0);
    setError("");
  }
  const entries = activity?.entries || [];
  const activityFoot = <>
    {activityError && <p className="alert" role="alert">{activityError}</p>}
    {!activity && !activityError && <p role="status">Загружаем список…</p>}
    {activity && (activity.has_more || activityOffset > 0) && <div className="access-pagination">
      <button className="secondary" disabled={!activityOffset} onClick={() => setActivityOffset(activityOffset-50)}>Назад</button>
      <span>Страница {activityOffset/50+1}</span>
      <button className="secondary" disabled={!activity.has_more} onClick={() => setActivityOffset(activityOffset+50)}>Далее</button>
    </div>}
  </>;
  return (
    <div className="club-admin">
      <div className="admin-intro">
        <h1>Управление клубом</h1>
        <button
          className="secondary"
          disabled={busy}
          onClick={() => {
            setError("");
            Promise.all([load(),refreshPublic()]).catch(e => onError(e.message));
          }}
        >
          <RefreshCw size={17} />
          Обновить
        </button>
      </div>
      <nav className="track-tabs" aria-label="Треки программы">{[["student","ТРЕК «УЧЕНИК»"],["parent","ТРЕК «РОДИТЕЛЬ»"]].map(([id,label])=><button key={id} disabled={busy} className={track===id?"active":"secondary"} aria-pressed={track===id} onClick={()=>setTrack(id)}>{label}</button>)}</nav>
      <p className="small muted">Сейчас выбран {parent ? "родительский" : "ученический"} трек. Миссии, баллы, подарки и настройки других треков не изменяются.</p>
      {manager && <dl className="admin-metrics">
        {[
          ["Участников", data.totals.users],
          [parent ? "Выполнено заданий" : "Принято роликов", data.totals.accepted],
          ["Баллов в обороте", data.totals.points],
          [
            parent ? "На проверке" : "Просмотров",
            parent ? data.totals.pending : data.totals.views,
          ],
        ].map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{format(value || 0)}</dd>
          </div>
        ))}
      </dl>}
      <nav className="admin-tabs" aria-label="Разделы управления">
        {availableSections.map(([id, label]) => (
            <button
              key={id}
              className={section === id ? "active" : ""}
              aria-current={section === id ? "page" : undefined}
              onClick={() => openSection(id)}
            >
              {label}
            </button>
          ))}
      </nav>
      <label className="admin-section-select">
        Раздел управления
        <select value={section} onChange={(e) => openSection(e.target.value)}>
          {availableSections.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      {error && !modal && (
        <div className="alert" role="alert">
          <AlertCircle size={18} />
          {error}
        </div>
      )}
      {section === "queue" && (
        <section className="panel">
          <div className="panel-heading">
            <h3>{parent ? "Задания родителей" : "Ролики учеников"}</h3>
            <div className="admin-toolbar">
              <F label="Статус проверки"><select
              aria-label="Статус проверки"
              value={filter}
              onChange={(e) => { setActivityOffset(0); setFilter(e.target.value); }}
            >
              <option value="pending">На проверке</option>
              {!parent && <option value="views">Проверить просмотры</option>}
              <option value="approved">Принятые</option>
              <option value="rejected">Нужно уточнить</option>
              <option value="all">Все</option>
            </select></F>
              <DateOrder value={queueOrder} change={value => { setActivityOffset(0); setQueueOrder(value); }} />
            </div>
          </div>
          {activity && !entries.length && (
            <div className="empty">
              <Check size={32} />
              <h3>{parent ? "В этой очереди пока нет заданий" : filter === "pending" ? "Все ролики проверены" : "Здесь пока нет роликов"}</h3>
              {filter === "pending" && <p>{parent ? "Когда родитель отправит подтверждение, оно появится здесь." : "Когда участник отправит ролик, он появится здесь."}</p>}
            </div>
          )}
          {entries.map((s: Row) => (
            <article className="admin-record" key={s.id}>
              <div>
                <b>{s.mission_title}</b>
                <p>
                  {s.user_name} · {s.user_id}
                </p>
                {s.url && <a href={s.url} target="_blank" rel="noreferrer">Открыть публикацию <ExternalLink size={13} /></a>}
                {s.comment && <p>{s.comment}</p>}
                {s.attachment_id && <Attachment id={s.attachment_id} />}
                {!parent && <small>
                  Опубликован: {date(s.published_at)} МСК · просмотры по {date(s.due_at)} МСК
                  <br />Итоговая проверка с {date(s.payout_due_at)} МСК
                </small>}
                <small>За участие — {s.base} баллов</small>
                <StatusBadge status={s.status} />
                {!parent && s.views !== null && (
                  <small>
                    {format(s.views)} просмотров · бонус {s.views_bonus}
                  </small>
                )}
                {s.reason && <p>{s.reason}</p>}
              </div>
              <div className="admin-record-actions">
                {s.status === "pending" && (
                  <>
                    <button
                      disabled={busy}
                      onClick={() =>
                        edit("review", {
                          id: s.id,
                          action: "approve",
                          title: s.mission_title,
                          base: s.base,
                          url: s.url,
                          published_at: s.published_at,
                        })
                      }
                    >
                      <Check size={16} />
                      Принять
                    </button>
                    <button
                      className="secondary"
                      onClick={() =>
                        edit("review", {
                          id: s.id,
                          action: "reject",
                          title: s.mission_title,
                          reason: "",
                        })
                      }
                    >
                      Запросить уточнение
                    </button>
                  </>
                )}
                {parent && s.reach_enabled === 1 && s.status === "approved" && <><small>{s.reach_terms}</small>{s.reach_settled ? <small>{s.reach_count !== null && <>{format(s.reach_count)} охватов · </>}бонус {s.views_bonus} баллов</small> : manager && <button className="secondary" disabled={busy || new Date(s.payout_due_at).getTime() > Date.now()} onClick={()=>edit("reach",{id:s.id,title:s.mission_title,amount:0,evidence:"",reach_count:0,reach_table:s.reach_table,bonus1:s.bonus1,bonus2:s.bonus2,bonus3:s.bonus3})}>Добавить бонус за охваты</button>}<small>Проверка охватов с {date(s.payout_due_at)} МСК</small></>}
                {!parent && s.status === "approved" && s.views === null && (
                  <button
                    className="secondary"
                    disabled={new Date(s.payout_due_at).getTime() > Date.now()}
                    onClick={() =>
                      edit("views", {
                        id: s.id,
                        views: 0,
                        sampled_at: localDate(s.due_at),
                        evidence: "",
                        title: s.mission_title,
                      })
                    }
                  >
                    Учесть просмотры
                  </button>
                )}
              </div>
            </article>
          ))}
          {activityFoot}
        </section>
      )}
      {section === "missions" && (
        <section className="panel">
          <div className="panel-heading">
            <h3>Миссии клуба</h3>
            <button
              onClick={() =>
                edit("mission", {
                  title: "",
                  description: "",
                  difficulty: "simple",
                  base: 50,
                  bonus1: 50,
                  bonus2: 75,
                  bonus3: 100,
                  active: true,
                  position: data.all_missions.length,
                  proof_type: parent ? "fact" : "link", platforms: "[]", reach_table: parent,
                })
              }
            >
              <Plus size={17} />
              Добавить миссию
            </button>
          </div>
          <label className="toggle"><input type="checkbox" checked={showArchive} onChange={e=>setShowArchive(e.target.checked)} />Завершённые миссии · архив</label>
          {data.all_missions.filter((m:Row)=>showArchive ? !!m.archived_at : !m.archived_at).map((m: Row) => (
            <div className="record" key={m.id}>
              <div className="record-content">
                <b>{m.title}</b>
                <small>
                  {m.difficulty === "simple" ? "Простая" : "Сложная"} · {parent ? m.base : `${m.base}–${m.base + Math.max(m.bonus1, m.bonus2, m.bonus3)}`} баллов{parent && !!m.reach_enabled && " + бонус за охваты"} ·{" "}
                  {m.archived_at ? "Завершена" : m.deadline && new Date(m.deadline).getTime()<Date.now() ? "Срок истёк" : m.active ? "Опубликована" : "Скрыта"}
                  {m.deadline && <> · до {date(m.deadline)} МСК</>}
                </small>
              </div>
              <div className="record-actions"><button className="secondary" onClick={()=>edit("participants",{id:m.id,title:m.title})}>Участники</button>
              {!m.archived_at && <button className="secondary" onClick={()=>edit("archive",m)}>Завершить задание</button>}
              {!m.archived_at && <button className="secondary" onClick={() => edit("mission", m)}>
                <Pencil size={16} />
                Изменить
              </button>}</div>
            </div>
          ))}
        </section>
      )}
      {section === "messages" && manager && <Communications key={track} track={track} data={data} refresh={load} onError={onError} />}
      {section === "market" && (
        <section className="panel">
          <div className="panel-heading">
            <h3>Каталог подарков</h3>
            <button
              onClick={() =>
                edit("product", {
                  name: "",
                  description: "",
                  category: "certificate",
                  price: 500,
                  stock: 0,
                  min_videos: parent ? 0 : 3,
                  requires_top: false,
                  active: true,
                })
              }
            >
              <Plus size={17} />
              Добавить подарок
            </button>
          </div>
          {data.all_products.map((p: Row) => (
            <div className="record" key={p.id}>
              <div className="record-content">
                <b>{p.name}</b>
                <small>
                  {format(p.price)} баллов · остаток {p.stock} ·{" "}
                  {p.active ? "Опубликован" : "Скрыт"}
                </small>
              </div>
              <button className="secondary" onClick={() => edit("product", p)}>
                <Pencil size={16} />
                Изменить
              </button>
            </div>
          ))}
          <div className="notice">
            Начальные остатки равны нулю. Укажите реальные доступные подарки
            перед запуском обменов.
          </div>
        </section>
      )}
      {section === "orders" && (
        <section className="panel">
          <h3>Обмены участников</h3>
          <div className="admin-toolbar">
            <F label="Статус обмена"><select value={exchangeStatus} onChange={e => { setActivityOffset(0); setExchangeStatus(e.target.value); }}>
              <option value="all">Все</option><option value="pending">Оформлен</option>
              <option value="processing">Готовим подарок</option><option value="delivered">Выдан</option><option value="cancelled">Отменён</option>
            </select></F>
            <DateOrder value={exchangeOrder} change={value => { setActivityOffset(0); setExchangeOrder(value); }} />
          </div>
          {activity && !entries.length && <div className="empty">
            <h3>{exchangeStatus === "all" ? "Обменов ещё нет" : "Обменов с таким статусом пока нет"}</h3>
            {exchangeStatus === "all" && <p>Оформленные подарки появятся здесь.</p>}
          </div>}
          {entries.map((o: Row) => (
            <div className="record" key={o.id}>
              <div className="record-content">
                <b>
                  {o.product_name} · {o.user_name}
                </b>
                <small>
                  {format(o.price)} баллов · {date(o.created_at)} МСК
                </small>
                <StatusBadge status={o.status} order />
              </div>
              {!["cancelled", "delivered"].includes(o.status) && (
                <button className="secondary" onClick={() => edit("order", o)}>
                  Обработать
                </button>
              )}
            </div>
          ))}
          {activityFoot}
        </section>
      )}
      {section === "access" && owner && <AccessManager onError={onError} onSuccess={onSuccess} />}
      {section === "users" && <Participants key={track} track={track} revision={data} edit={edit} />}
      {section === "wheel" && (
        <form
          className="panel"
          onSubmit={(e) => {
            e.preventDefault();
            save("settings", config);
          }}
        >
          <h3>Экономика колеса</h3>
          <p>
            Один баланс для вращений и подарков. Награды за друзей и выигрыши
            поступают на него же. Приглашение засчитывается после первого
            принятого ролика друга.
          </p>
          <div className="form-grid">
            <N
              label="Баллов за друга"
              name="referral_bonus"
              form={config}
              set={setConfigField}
            />
            <N
              label="Стоимость вращения в баллах"
              name="spin_cost"
              form={config}
              set={setConfigField}
              min={1}
            />
            <N
              label={parent ? "Вращений за принятое задание" : "Бесплатных вращений за принятый ролик"}
              name="free_spins_per_video"
              form={config}
              set={setConfigField}
              max={100}
            />
          </div>
          {!parent && <T
            label="Включить награду за приглашения"
            name="referral_enabled"
            form={config}
            set={setConfigField}
          />}
          <T
            label="Открыть колесо участникам"
            name="wheel_enabled"
            form={config}
            set={setConfigField}
          />
          <div className="panel-heading">
            <h3>Призы и вероятности</h3>
            <button
              type="button"
              className="secondary"
              onClick={() =>
                setConfigField("wheel_prizes", [
                  ...config.wheel_prizes,
                  { points: 0, weight: 0 },
                ])
              }
            >
              <Plus size={16} />
              Приз
            </button>
          </div>
          {config.wheel_prizes.map((p: Row, i: number) => (
            <div className="prize-row" key={i}>
              <F label="Баллов (до 300)">
                <input
                  required
                  type="number"
                  min="0"
                  max="300"
                  value={p.points}
                  onChange={(e) =>
                    setConfigField(
                      "wheel_prizes",
                      config.wheel_prizes.map((x: Row, j: number) =>
                        j === i ? { ...x, points: Number(e.target.value) } : x,
                      ),
                    )
                  }
                />
              </F>
              <F label="Вероятность, %">
                <input
                  required
                  type="number"
                  min="0.01"
                  max="100"
                  step="0.01"
                  value={p.weight / 100}
                  onChange={(e) =>
                    setConfigField(
                      "wheel_prizes",
                      config.wheel_prizes.map((x: Row, j: number) =>
                        j === i
                          ? {
                              ...x,
                              weight: Math.round(Number(e.target.value) * 100),
                            }
                          : x,
                      ),
                    )
                  }
                />
              </F>
              <button
                type="button"
                className="icon-button"
                aria-label="Удалить приз"
                onClick={() =>
                  setConfigField(
                    "wheel_prizes",
                    config.wheel_prizes.filter((_: Row, j: number) => j !== i),
                  )
                }
              >
                <X />
              </button>
            </div>
          ))}
          <div className="notice">
            <Sparkles size={20} />
            <span>
              Сумма:{" "}
              <b>
                {config.wheel_prizes.reduce(
                  (sum: number, p: Row) => sum + p.weight,
                  0,
                ) / 100}
                %
              </b>{" "}
              · Средняя выдача:{" "}
              <b>
                {(
                  config.wheel_prizes.reduce(
                    (sum: number, p: Row) => sum + p.weight * p.points,
                    0,
                  ) / 10000
                ).toFixed(2)}{" "}
                балла за вращение
              </b>
              . Это расход в баллах, а не рублёвая прибыль.
            </span>
          </div>
          <p className="small muted">
            Приз с нулевой вероятностью нужно удалить из колеса. Распределение задаёт реальные шансы выигрыша. Новые настройки применяются только к
            новым вращениям.
          </p>
          <button disabled={busy}>
            {busy ? "Сохраняем…" : "Сохранить настройки колеса"}
          </button>
        </form>
      )}
      {section === "settings" && (
        <form
          className="panel"
          onSubmit={(e) => {
            e.preventDefault();
            save("settings", config);
          }}
        >
          <h3>Правила участия</h3>
          {parent ? <p className="notice">Без недельного лимита. Миссия принимается один раз, после отказа разрешено исправление. Основные баллы добавляются после принятия; бонус за охваты — вручную через 14 дней, если включён в миссии. Топ-амбассадорства нет.</p> : <>
          <div className="form-grid">
            <N
              label="Общий лимит роликов в неделю"
              name="weekly_limit"
              form={config}
              set={setConfigField}
              min={1}
              max={100}
            />
            <N
              label="Принятых роликов для топ-статуса"
              name="top_videos"
              form={config}
              set={setConfigField}
              min={1}
              max={10000}
            />
            <N
              label="Просмотров для топ-статуса"
              name="top_views"
              form={config}
              set={setConfigField}
              min={1}
              max={1e9}
            />
          </div>
          </>}
          <F label="Telegram-чат для вопросов из FAQ">
            <input
              type="text"
              inputMode="url"
              maxLength={300}
              autoCapitalize="none"
              spellCheck={false}
              placeholder="@имя_чата или https://t.me/+…"
              value={config.support_chat_url || ""}
              onChange={(e) => setConfigField("support_chat_url", e.target.value)}
            />
            <small className="muted">Укажите публичный чат или приглашение в закрытую группу. Пустое поле отключает кнопку «Задать вопрос».</small>
          </F>
          <F label="Объявление для всех участников">
            <textarea
              maxLength={1000}
              rows={4}
              value={config.notice}
              onChange={(e) => setConfigField("notice", e.target.value)}
            />
          </F>
          {!parent && <div className="notice"><ShieldCheck size={20} />Уже полученный топ-статус сохраняется при изменении порогов.</div>}
          <button disabled={busy}>Сохранить правила</button>
          <hr />
          <h3>Telegram-бот</h3>
          <p>
            Сейчас: <b>@{data.bot_username}</b>
          </p>
          <p className="small muted">
            Бот меняется без пересоздания приложения. Имя — переменная
            BOT_USERNAME, токен — Cloudflare Secret BOT_TOKEN, владелец —
            OWNER_TELEGRAM_ID. После замены токена закройте Mini App и откройте
            его в новом боте.
          </p>
        </form>
      )}
      {section === "resets" && (
        <section className="panel">
          <div className="panel-heading">
            <h3>Обнуление и пополнение техники</h3>
            <button
              disabled={data.reset_events.some(
                (r: Row) => r.status === "scheduled",
              )}
              onClick={() =>
                edit("reset", {
                  due_at: "",
                  restock: 0,
                  product_id:
                    data.all_products.find((p: Row) => p.category === "tech")
                      ?.id || "",
                  confirmed: false,
                })
              }
            >
              <Plus size={17} />
              Запланировать
            </button>
          </div>
          <p>
            Общий баланс баллов обнуляется после предупреждения минимум за 120
            часов. Принятые ролики, просмотры, топ-статус и бесплатные вращения
            сохраняются.
          </p>
          <p className="small muted">
            Отложенные награды и возвраты по отменённым обменам поступают в
            текущий баланс, в том числе после обнуления. Оформленные обмены
            сохраняются.
          </p>
          {data.reset_events.map((r: Row) => (
            <div className="record" key={r.id}>
              <div className="record-content">
                <b>{date(r.due_at)} МСК</b>
                <small>
                  {
                    (
                      {
                        scheduled: "Запланировано",
                        completed: "Выполнено",
                        cancelled: "Отменено",
                      } as Row
                    )[r.status]
                  }
                </small>
              </div>
              {r.status === "scheduled" && (
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() => edit("cancel_reset", { id: r.id })}
                >
                  Отменить
                </button>
              )}
            </div>
          ))}
        </section>
      )}
      {section === "audit" && <AuditLog key={track} track={track} manager={manager} revision={data} />}
      {modal && (
        <Modal title={({
          participants: "Участники миссии", archive: "Завершить миссию", mission: "Настройки миссии",
          product: "Настройки подарка", review: form.action === "approve" ? "Принять решение участника" : "Запросить уточнение",
          reach: "Бонус за охваты", views: "Учесть просмотры", adjust: "Корректировка баланса",
          order: "Обработка обмена", reset: "Запланировать обнуление", cancel_reset: "Отменить обнуление",
          track: "Смена трека участника",
        } as Row)[modal.type]} close={() => { if (!saveLock.current) setModal(null); }}>
            {error && (
              <div className="alert" role="alert">
                {error}
              </div>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const routes: Row = {
                  archive: "mission-archive", mission: "missions",
                  product: "products",
                  review: "review",
                  reach: "reach-bonus", views: "views",
                  adjust: "adjust",
                  order: "orders",
                  reset: "resets",
                  cancel_reset: "resets/cancel", track: "track",
                };
                const payload =
                  modal.type === "views"
                    ? {
                        ...form,
                        sampled_at: new Date(form.sampled_at).toISOString(),
                      }
                    : modal.type === "reset"
                      ? {
                          due_at: new Date(form.due_at).toISOString(),
                          restock: form.product_id
                            ? { [form.product_id]: form.restock }
                            : {},
                        }
                      : form;
                save(routes[modal.type], payload);
              }}
            >
              {modal.type === "reach" && <>
                <p>{form.title}</p>
                <p>Основные баллы уже в копилке. Проверьте охваты и сохраните итог один раз, даже если бонус равен нулю.</p>
                {form.reach_table ? <>
                  <N label="Подтверждённые охваты" name="reach_count" form={form} set={set} max={1000000000} />
                  <p className="notice">Бонус по условиям на момент отправки: {format(reachBonus(form.reach_count, {bonus1:form.bonus1,bonus2:form.bonus2,bonus3:form.bonus3}))} баллов.</p>
                </> : <N label="Бонус, баллов" name="amount" form={form} set={set} max={1000000} />}
                <F label="Итоги проверки охватов"><textarea required minLength={5} maxLength={2000} value={form.evidence} onChange={e=>set("evidence",e.target.value)} /></F>
              </>}
              {modal.type === "track" && <><p>{form.name} · {form.user_id}</p><p>Балансы, задания и покупки не переносятся между треками. Они сохраняются в прежнем треке.</p><F label="Новый трек"><select value={form.track} onChange={e=>set("track",e.target.value)}><option value="student">Ученик</option><option value="parent">Родитель</option></select></F><F label="Причина смены"><textarea required minLength={3} maxLength={1000} value={form.reason} onChange={e=>set("reason",e.target.value)} /></F></>}
              {modal.type === "participants" && <MissionParticipants id={form.id} track={track} />}
              {modal.type === "archive" && <><p>Завершить миссию «{form.title}»?</p><p>Она исчезнет из активных миссий и переместится в архив. Участники, решения и баллы сохранятся, а уже отправленные решения можно будет проверить.</p></>}
              {modal.type === "mission" && (
                <>
                  <F label="Дедлайн (необязательно)"><input type="datetime-local" value={form.deadline || ""} onChange={e=>set("deadline",e.target.value)} /><small>Время устройства. Участнику покажем дату по Москве. После этой даты новые решения не принимаются. Оставьте пустым, если срока нет.</small></F>
                  <F label="Название">
                    <input
                      required
                      maxLength={150}
                      value={form.title}
                      onChange={(e) => set("title", e.target.value)}
                    />
                  </F>
                  <F label="Описание, требования, примеры и ссылки">
                    <textarea
                      required
                      rows={9}
                      maxLength={12000}
                      value={form.description}
                      onChange={(e) => set("description", e.target.value)}
                    />
                  </F>
                  {parent && <>
                    <T label="Дополнительный бонус за охваты" name="reach_enabled" form={form} set={set} />
                    {!!form.reach_enabled && <>
                      <T label="Начислять по таблице охватов" name="reach_table" form={form} set={set} />
                      <F label={form.reach_table ? "Дополнительные условия (по желанию)" : "Условия бонуса для участника"}>
                        <textarea required={!form.reach_table} minLength={form.reach_table ? undefined : 5} maxLength={4000} value={form.reach_terms || ""} onChange={e=>set("reach_terms",e.target.value)} />
                        <small>Проверить охваты можно через 14 дней после отправки. Отправленные решения сохраняют свои условия.</small>
                      </F>
                    </>}
                  </>}
                  {parent && <F label="Как подтвердить выполнение"><select value={form.proof_type || "fact"} onChange={e=>set("proof_type",e.target.value)}><option value="fact">Факт выполнения и комментарий</option><option value="link">Ссылка на публикацию</option><option value="screenshot">Обязательный скриншот</option></select></F>}
                  <F label="Разрешённые платформы"><div className="platform-options">{[["tiktok","TikTok"],["youtube","YouTube / Shorts"],["vk","ВКонтакте"],["telegram","Telegram"],["instagram","Instagram / Reels"],["rutube","Rutube"],["dzen","Дзен"],["other","Другие сайты"]].map(([id,label])=>{const selected=typeof form.platforms==="string"?JSON.parse(form.platforms || "[]"):(form.platforms || []);return <label key={id}><input type="checkbox" checked={selected.includes(id)} onChange={e=>set("platforms",JSON.stringify(e.target.checked?[...selected,id]:selected.filter((p:string)=>p!==id)))} />{label}</label>;})}</div><small>Пустой список — любая платформа. Для заданий без ссылки список не нужен.</small></F>
                  <F label="Сложность">
                    <select
                      value={form.difficulty}
                      onChange={(e) => {
                        const complex = e.target.value === "complex";
                        setForm((old) => ({
                          ...old,
                          difficulty: e.target.value,
                          base: complex ? 100 : 50,
                          bonus1: complex ? 100 : 50,
                          bonus2: complex ? 150 : 75,
                          bonus3: complex ? 200 : 100,
                        }));
                      }}
                    >
                      <option value="simple">Простая</option>
                      <option value="complex">Сложная</option>
                    </select>
                  </F>
                  <div className="form-grid">
                    <N label="За принятие" name="base" form={form} set={set} />
                    {(!parent || (form.reach_enabled && form.reach_table)) && [
                      ["bonus1","Бонус за 500–1 999"], ["bonus2","Бонус за 2 000–4 999"], ["bonus3","Бонус за 5 000 и больше"],
                    ].map(([name,label]) => <N key={name} label={label} name={name} form={form} set={set} />)}
                    <N
                      label="Порядок"
                      name="position"
                      form={form}
                      set={set}
                      max={1000}
                    />
                  </div>
                  <T
                    label="Опубликовать миссию"
                    name="active"
                    form={form}
                    set={set}
                  />
                  <p className="small muted">
                    Уже отправленные ролики сохранят обещанные награды.
                  </p>
                </>
              )}
              {modal.type === "product" && (
                <>
                  <F label="Название">
                    <input
                      required
                      value={form.name}
                      onChange={(e) => set("name", e.target.value)}
                    />
                  </F>
                  <F label="Описание">
                    <textarea
                      rows={3}
                      value={form.description}
                      onChange={(e) => set("description", e.target.value)}
                    />
                  </F>
                  <F label="Фотография подарка"><input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{set("photoFile",e.target.files?.[0] || null);if(modal)modal.uploadKey=requestKey();}} /><small>Рекомендуем 1200 × 900 пикселей (4:3), предмет по центру. PNG, JPEG или WebP до 8 МБ, сожмём до 1 МБ. Избегайте мелкого текста на фото.</small></F>
                  {(form.image_id || form.photoFile) && <><CatalogImagePreview id={form.image_id} file={form.photoFile} /><button type="button" className="secondary" onClick={()=>{set("image_id",null);set("photoFile",null);}}>Убрать фото</button></>}
                  <F label="Категория">
                    <select
                      value={form.kind || form.category}
                      onChange={(e) => set("kind", e.target.value)}
                    >
                      <option value="certificate">Сертификат</option>
                      <option value="tech">Техника</option><option value="merch">Мерч</option><option value="foxies">Фоксики на платформе</option><option value="promo">Промокоды</option><option value="other">Другое</option>
                    </select>
                  </F>
                  <div className="form-grid">
                    <N
                      label="Цена в баллах"
                      name="price"
                      form={form}
                      set={set}
                      min={1}
                    />
                    <N
                      label="Доступный остаток"
                      name="stock"
                      form={form}
                      set={set}
                    />
                    <N
                      label={parent ? "Минимум принятых заданий" : "Минимум принятых роликов"}
                      name="min_videos"
                      form={form}
                      set={set}
                      max={1000}
                    />
                  </div>
                  {!parent && <T
                    label="Требовать топ-статус"
                    name="requires_top"
                    form={form}
                    set={set}
                  />}
                  <T
                    label="Опубликовать подарок"
                    name="active"
                    form={form}
                    set={set}
                  />
                </>
              )}
              {modal.type === "review" && (
                <>
                  <h3>{form.title}</h3>
                  {form.action === "approve" && !parent && (
                    <p>
                      <a href={form.url} target="_blank" rel="noreferrer">Открыть публикацию</a>
                      <br />Перед принятием сверьте дату публикации с заявкой: {date(form.published_at)} МСК.
                    </p>
                  )}
                  {form.action === "approve" ? (
                    parent ? <p>Задание будет принято. Сразу начислим {form.base} баллов на родительский баланс. Повторное выполнение этой миссии закроется.</p> : <p>
                      Отметим ролик принятым. Базовые {form.base} баллов и бонус
                      за просмотры начислим при итоговой проверке, не раньше 14 дней со сдачи.
                    </p>
                  ) : (
                    <F label="Что участнику нужно уточнить?">
                      <textarea
                        required
                        maxLength={1000}
                        rows={4}
                        value={form.reason}
                        onChange={(e) => set("reason", e.target.value)}
                      />
                    </F>
                  )}
                </>
              )}
              {modal.type === "views" && (
                <>
                  <p>{form.title}</p>
                  <N
                    label="Просмотры за первые 14 дней"
                    name="views"
                    form={form}
                    set={set}
                    max={1e9}
                  />
                  <F label="Время снимка статистики (ваш часовой пояс)">
                    <input
                      type="datetime-local"
                      required
                      value={form.sampled_at}
                      onChange={(e) => set("sampled_at", e.target.value)}
                    />
                  </F>
                  <F label="Подтверждение: ссылка на снимок или описание источника">
                    <textarea
                      rows={4}
                      minLength={5}
                      required
                      value={form.evidence}
                      onChange={(e) => set("evidence", e.target.value)}
                    />
                  </F>
                  <p className="small muted">
                    Текущие просмотры после 14 дней не заменяют исторический
                    снимок. Если подтверждения нет, оставьте заявку без
                    начисления до выяснения.
                  </p>
                </>
              )}
              {modal.type === "adjust" && (
                <>
                  <h3>{form.name}</h3>
                  <F label="Что изменить">
                    <select
                      value={form.currency}
                      onChange={(e) => set("currency", e.target.value)}
                    >
                      <option value="points">Общий баланс баллов</option>
                      {!parent && <option value="free_spins">Бесплатные вращения</option>}
                    </select>
                  </F>
                  <N
                    label="Изменение (минус — списание)"
                    name="amount"
                    form={form}
                    set={set}
                    min={-100000}
                  />
                  <F label="Причина">
                    <textarea
                      required
                      minLength={3}
                      value={form.reason}
                      onChange={(e) => set("reason", e.target.value)}
                    />
                  </F>
                </>
              )}
              {modal.type === "order" && (
                <>
                  <h3>
                    {form.product_name} · {form.user_name}
                  </h3>
                  <F label="Статус">
                    <select
                      value={form.status}
                      onChange={(e) => set("status", e.target.value)}
                    >
                      <option value="pending" disabled>
                        Оформлен
                      </option>
                      <option value="processing">В обработке</option>
                      <option value="delivered">Выдан</option>
                      <option value="cancelled">
                        Отменить с возвратом баллов
                      </option>
                    </select>
                  </F>
                  <F label="Информация для участника (код сертификата или порядок получения)">
                    <textarea
                      required={form.status === "delivered"}
                      rows={4}
                      value={form.delivery}
                      onChange={(e) => set("delivery", e.target.value)}
                    />
                  </F>
                  {form.status === "cancelled" && (
                    <div className="notice warning">
                      Баллы вернутся на текущий баланс, подарок — в доступный
                      остаток.
                    </div>
                  )}
                </>
              )}
              {modal.type === "reset" && (
                <>
                  <F label="Дата и время обнуления (часовой пояс устройства)">
                    <input
                      type="datetime-local"
                      required
                      value={form.due_at}
                      onChange={(e) => set("due_at", e.target.value)}
                    />
                  </F>
                  <F label="Пополнить после обнуления">
                    <select
                      value={form.product_id}
                      onChange={(e) => set("product_id", e.target.value)}
                    >
                      <option value="">Без пополнения</option>
                      {data.all_products
                        .filter((p: Row) => p.category === "tech")
                        .map((p: Row) => (
                          <option value={p.id} key={p.id}>
                            {p.name}
                          </option>
                        ))}
                    </select>
                  </F>
                  <N
                    label="Добавить единиц техники"
                    name="restock"
                    form={form}
                    set={set}
                  />
                  <div className="notice warning">
                    Участники сразу увидят предупреждение. Через минимум 120
                    часов общий баланс баллов обнулится. Бесплатные вращения,
                    прогресс и статус сохранятся. Отложенные награды и возвраты
                    поступят в новый баланс.
                  </div>
                  <T
                    label="Подтверждаю дату, правила обнуления и отправку предупреждения"
                    name="confirmed"
                    form={form}
                    set={set}
                  />
                </>
              )}
              {modal.type === "cancel_reset" && (
                <p>
                  Баланс участников сохранится. Система сообщит им об отмене
                  обнуления.
                </p>
              )}
              {modal.type !== "participants" && <button
                className="wide"
                disabled={
                  busy ||
                  (modal.type === "reset" && !form.confirmed) ||
                  (modal.type === "order" && form.status === "pending")
                }
              >
                {busy ? "Сохраняем…" : modal.type === "archive" ? "Завершить задание" : modal.type === "review" ? (form.action === "approve" ? "Подтвердить принятие" : "Отправить на уточнение") : "Сохранить"}
              </button>}
            </form>
        </Modal>
      )}
    </div>
  );
}
