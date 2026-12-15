import { appPath } from "./path";
import React, { useEffect, useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  UserRound,
  ShoppingBag,
  Target,
  Crown,
  CircleDashed,
  Plus,
  X,
  Check,
  Film,
  Sparkles,
  Gift,
  Play,
  MessageCircle,
  Send,
  Copy,
  ShieldCheck,
  Settings2,
  Users,
  Package,
  ClipboardCheck,
  LogOut,
  ExternalLink,
  RefreshCw,
  ChevronDown,
  ChevronRight,
  ArrowUpRight,
  CheckCircle2,
  AlertCircle,
  History,
  LockKeyhole,
  CalendarClock,
  Pencil,
  LoaderCircle,
  Star,
} from "lucide-react";
import { api, tg, format, date, ApiError, requestKey } from "./api";
import "./style.css";
import "./catalog.css";
import { StatusBadge } from "./StatusBadge";
import { parentLevelThresholds } from "../server/program";
import { Modal } from "./Modal";
import { Admin } from "./Admin";
import { Wheel, type WheelPrize } from "./Wheel";
import type { WheelMotion } from "./wheel-motion";
import { ProfileHelp } from "./ProfileHelp";
import { Attachment, uploadScreenshot } from "./Attachment";

type Row = Record<string, any>;
const tabs = [
  { id: "profile", label: "Личный кабинет", short: "Кабинет", icon: UserRound },
  { id: "market", label: "Маркет", short: "Маркет", icon: ShoppingBag },
  { id: "missions", label: "Миссии", short: "Миссии", icon: Target },
  { id: "top", label: "Топ-Амбассадор", short: "Топ", icon: Crown },
  {
    id: "wheel",
    label: "Колесо баллов",
    short: "Колесо",
    icon: CircleDashed,
  },
];
function Badge({
  children,
  tone = "",
}: {
  children: React.ReactNode;
  tone?: string;
}) {
  return <span className={"badge " + tone}>{children}</span>;
}
function IconBox({
  children,
  tone = "",
}: {
  children: React.ReactNode;
  tone?: string;
}) {
  return <div className={"icon-box " + tone}>{children}</div>;
}
function Empty({
  icon: Icon = Film,
  title,
  children,
}: {
  icon?: any;
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="empty">
      <Icon size={32} />
      <h3>{title}</h3>
      <p>{children}</p>
    </div>
  );
}
function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}
function NumberField({
  label,
  value,
  onChange,
  min = 0,
  max = 100000,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
}) {
  return (
    <Field label={label}>
      <input
        type="number"
        min={min}
        max={max}
        required
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </Field>
  );
}
function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="toggle">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>{label}</span>
    </label>
  );
}
function RichText({ text }: { text: string }) {
  return (
    <div className="rich-text">
      {text.split(/(https:\/\/[^\s]+)/g).map((part, i) =>
        part.startsWith("https://") ? (
          <a key={i} href={part} target="_blank" rel="noreferrer">
            {part}
          </a>
        ) : (
          <React.Fragment key={i}>{part}</React.Fragment>
        ),
      )}
    </div>
  );
}
function Fox({ className = "" }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 160 150"
      fill="none"
      aria-hidden="true"
    >
      <path d="m19 12 50 31h22l50-31-9 81-52 43-52-43z" fill="#FF8B3D" />
      <path d="m28 77 39 9 13 30 13-30 39-9-7 22-45 37-45-37z" fill="#FFF6EC" />
      <path d="m39 36 19 13-17 13zm82 0-19 13 17 13z" fill="#FFC491" />
      <path d="m70 107 10 8 10-8" fill="#30281F" />
      <path
        d="m50 77 13 4m34 0 13-4"
        stroke="#30281F"
        strokeWidth="6"
        strokeLinecap="round"
      />
    </svg>
  );
}

function App() {
  const [tab, setTab] = useState(
    location.pathname.startsWith(appPath("/admin"))
      ? "admin"
      : tabs.find((t) => location.pathname === appPath("/app/" + t.id))?.id ||
          "profile",
  );
  const [pub, setPub] = useState<Row | null>(null),
    [personal, setPersonal] = useState<Row | null>(null);
  const [error, setError] = useState(""),
    [authError, setAuthError] = useState(""),
    [toast, setToast] = useState("");
  const [busy, setBusy] = useState(false),
    [modal, setModal] = useState<Row | null>(null);
  const [spinning, setSpinning] = useState(false),
    [winningIndex, setWinningIndex] = useState<number | null>(null),
    [win, setWin] = useState<number | null>(null);
  const [missionFilter, setMissionFilter] = useState("all");
  const [wheelSnapshot, setWheelSnapshot] = useState<WheelPrize[] | null>(null);
  const [syncError, setSyncError] = useState("");
  const [syncing, setSyncing] = useState(false);
  const refreshVersion = useRef(0);
  const spinLock = useRef(false);
  const wheel = useRef<WheelMotion>(null);
  const actionLock = useRef(false);
  const pendingSpinKey = useRef<string | null>(null);
  const pendingRedeem = useRef(new Map<string, string>());
  const user = personal?.user;
  const parent = (user?.track || pub?.track) === "parent";
  const visibleTabs = tabs.filter(t => !parent || !["top","wheel"].includes(t.id));
  useEffect(() => { if (parent && ["top","wheel"].includes(tab)) navigate("profile"); }, [parent,tab]);
  async function refresh() {
    const version = ++refreshVersion.current;
    let catalog: Row;
    let profile: Row | null = null;
    let loginError = "";
    try {
      catalog = await api("/public");
      if (tg()?.initData) {
        profile = await api("/me");
        if (profile?.user.track !== catalog.track) catalog = await api("/public");
      }
    } catch (e) {
      if (!(tg()?.initData && e instanceof ApiError && e.status === 401)) throw e;
      catalog = await api("/public", undefined, undefined, undefined, undefined, false);
      loginError = e.message;
      profile = null;
    }
    if (version !== refreshVersion.current) return;
    setPersonal(profile);
    setPub(catalog);
    setAuthError(loginError);
    setSyncError("");
  }
  async function syncAfterAction() {
    setSyncing(true);
    try {
      await refresh();
    } catch {
      setSyncError("Не удалось обновить данные после действия. Обновите кабинет, чтобы увидеть результат.");
    } finally {
      setSyncing(false);
    }
  }
  const syncNotice = syncError && <div className="notice warning" role="status">
    <span>{syncError}</span>
    <button className="secondary" disabled={syncing} onClick={syncAfterAction}>{syncing ? "Обновляем…" : "Обновить кабинет"}</button>
  </div>;
  useEffect(() => {
    tg()?.ready();
    tg()?.expand();
    tg()?.setHeaderColor?.("#ffffff");
    tg()?.setBackgroundColor?.("#ffffff");
    refresh().catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToast(""), 4500);
      return () => clearTimeout(timer);
    }
  }, [toast]);
  function navigate(next: string) {
    setTab(next);
    history.replaceState({}, "", appPath(next === "admin" ? "/admin" : "/app/" + next));
    window.scrollTo({ top: 0, behavior: "instant" });
    setError("");
  }
  function openTelegram() {
    const url = `https://t.me/${pub?.bot_username || "foxfordprivateclublogin_bot"}`;
    if (tg()?.openTelegramLink) tg().openTelegramLink(url);
    else window.open(url, "_blank", "noopener");
  }
  function requireUser() {
    if (!user) {
      setModal({ type: "login" });
      return false;
    }
    return true;
  }
  async function action(fn: () => Promise<any>, success: string) {
    if (actionLock.current || syncing || syncError) return;
    actionLock.current = true;
    setBusy(true);
    setError("");
    try {
      await fn();
      setModal(null);
      setToast(success);
      await syncAfterAction();
    } catch (e) {
      setError((e as Error).message);
      document
        .querySelector(".modal")
        ?.scrollTo({ top: 0, behavior: "smooth" });
    } finally {
      actionLock.current = false;
      setBusy(false);
    }
  }
  async function redeem(product: Row) {
    const productId = product.id as string;
    const key = pendingRedeem.current.get(productId) || requestKey();
    pendingRedeem.current.set(productId,key);
    try {
      await api("/redeem",{ product_id:productId, expected_price:product.price },key);
      pendingRedeem.current.delete(productId);
    } catch (e) {
      if (e instanceof ApiError && e.status < 500 && ![408,429].includes(e.status))
        pendingRedeem.current.delete(productId);
      throw e;
    }
  }
  async function spin() {
    if (spinLock.current || syncing || syncError || !requireUser()) return;
    spinLock.current = true;
    setSpinning(true);
    setError("");
    setWin(null);
    setWinningIndex(null);
    const motion = wheel.current;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15000);
    try {
      pendingSpinKey.current ||= requestKey();
      motion?.start();
      const result = await api("/spin", { expected_cost: user.free_spins > 0 ? 0 : config.spin_cost }, pendingSpinKey.current, controller.signal);
      window.clearTimeout(timeout);
      pendingSpinKey.current = null;
      setWheelSnapshot(result.prizes);
      await motion?.finish(result.index, result.prizes.length);
      setWinningIndex(result.index);
      setWin(result.points);
      try { tg()?.HapticFeedback?.notificationOccurred("success"); } catch { /* Optional device feedback. */ }
      await syncAfterAction();
    } catch (e) {
      if (e instanceof ApiError && e.status < 500 && ![408, 429].includes(e.status))
        pendingSpinKey.current = null;
      setError(controller.signal.aborted
        ? "Не получили ответ. Нажми ещё раз — повторно баллы не спишутся."
        : (e as Error).message);
      if (e instanceof ApiError && e.status === 409) await refresh().catch(() => {});
    } finally {
      window.clearTimeout(timeout);
      motion?.stop();
      spinLock.current = false;
      setSpinning(false);
    }
  }
  if (!pub)
    return (
      <div className="loading-screen">
        <img
          src={appPath("/brand/foxford-logo.svg")}
          width="137"
          height="40"
          alt="Фоксфорд"
        />
        <h2>Загружаем клуб</h2>
        {error ? (
          <>
            <p>{error}</p>
            <button onClick={() => location.reload()}>Попробовать снова</button>
          </>
        ) : (
          <LoaderCircle className="spinner" />
        )}
      </div>
    );
  if (user && !user.track_chosen) return <div className="onboarding panel">
    <img src={appPath("/brand/foxford-logo.svg")} width="150" alt="Фоксфорд" />
    <h1>Добро пожаловать в клуб!</h1><p>Давайте познакомимся! Для родителей и учеников мы подготовили свои миссии и подарки. Выберите подходящий вариант. Если понадобится помощь с выбором, напишите администратору.</p>
    {error && <div className="alert" role="alert">{error}</div>}
    {syncNotice}
    <div className="track-options">{[["student","Я ученик","Делись историями об учёбе, участвуй в миссиях и выбирай подарки"],["parent","Я родитель","Делитесь опытом, участвуйте в миссиях и выбирайте подарки"]].map(([track,title,text])=><button key={track} disabled={busy || syncing || !!syncError} onClick={()=>action(()=>api("/track",{track}),"Добро пожаловать в клуб!")}><strong>{title}</strong><span>{text}</span></button>)}</div>
  </div>;
  const config = pub.settings,
    missions = pub.missions as Row[],
    products = pub.products as Row[];
  const participation = new Map<string, Participation>(
    (personal?.mission_participation || []).map((entry: Participation & { mission_id: string }) => [entry.mission_id, entry]),
  );
  const currentParticipation = participation.get(modal?.mission?.id);
  const closedForParent = parent && !!(currentParticipation?.approved || currentParticipation?.pending);
  const reviewNote = parent && currentParticipation?.rejected && !closedForParent
    ? personal?.submissions.find((s: Row) => s.mission_id === modal?.mission?.id && s.status === "rejected")?.reason
    : "";
  const visibleMissions = missions.filter(m => missionFilter === "all" || m.difficulty === missionFilter);
  const activeTab = tabs.find((t) => t.id === tab);
  const reset = personal?.reset;
  return (
    <div className="layout">
      <div className="workspace">
        <header className="topbar">
          <a
            className="brand"
            href="/"
            aria-label="Фоксфорд — личный кабинет"
            onClick={(e) => {
              e.preventDefault();
              navigate("profile");
            }}
          >
            <img
              src={appPath("/brand/foxford-logo.svg")}
              alt="Фоксфорд"
              width="137"
              height="40"
            />
          </a>
          <span className="brand-program">
            Клуб
            <br />
            амбассадоров
          </span>
          <nav className="desktop-nav" aria-label="Разделы клуба">
            {visibleTabs.map((t) => (
              <button
                key={t.id}
                className={tab === t.id ? "active" : ""}
                aria-current={tab === t.id ? "page" : undefined}
                onClick={() => navigate(t.id)}
              >
                {t.label}
              </button>
            ))}
          </nav>
          <button
            className="account-button"
            aria-label={
              user ? `Личный кабинет: ${user.name}` : "Войти в личный кабинет"
            }
            onClick={() => navigate("profile")}
          >
            <UserRound size={19} />
            <span>{user ? user.name.split(" ")[0] : "Личный кабинет"}</span>
          </button>
        </header>
        <main>
          {syncNotice}
          {(error || authError) && (
            <div className="alert" role="alert">
              <AlertCircle size={20} />
              <span>{error || authError}</span>
              <button
                className="icon-button"
                aria-label="Закрыть сообщение"
                onClick={() => {
                  setError("");
                  setAuthError("");
                }}
              >
                <X size={18} />
              </button>
            </div>
          )}
          {config.notice && (
            <div className="notice">
              <MessageCircle size={20} />
              {config.notice}
            </div>
          )}
          {reset && (
            <div className="notice warning">
              <CalendarClock size={20} />
              <span>
                Баллы в копилке обнулятся <b>{date(reset.due_at)} МСК</b>.
                Статус и прогресс сохранятся.
              </span>
            </div>
          )}
          {tab === "missions" && (
            <>
              <section className="club-cover">
                <div className="hero">
                <h1>
                  {parent ? "Делитесь опытом." : "Снимай видео об учёбе."}
                  <br />
                  {parent ? "Получайте подарки." : "Получай подарки."}
                </h1>
                <p>
                  {parent ? "Выбирайте интересные миссии и делитесь результатом. Баллы за участие помогут приблизиться к подаркам." : "Расскажи об учёбе по-своему: выбери миссию, сними ролик и поделись ссылкой. Баллы за участие можно обменять на подарки."}
                </p>
                <div className="hero-actions">
                  <button
                    onClick={() =>
                      document
                        .getElementById("mission-catalog")
                        ?.scrollIntoView({
                          behavior: window.matchMedia(
                            "(prefers-reduced-motion: reduce)",
                          ).matches
                            ? "instant"
                            : "smooth",
                          block: "start",
                        })
                    }
                  >
                    Выбрать миссию
                  </button>
                  <button
                    className="secondary"
                    onClick={() => setModal({ type: "rules" })}
                  >
                    Как пополняется копилка
                  </button>
                </div>
                </div>
                <button className="club-pass" onClick={() => navigate("profile")}>
                  <img className="pass-wordmark" src={appPath("/brand/foxford-logo.svg")} alt="Фоксфорд" width="137" height="40" />
                  <strong>Карта <br />амбассадора</strong>
                  <span className="pass-footer">
                    <span>{user ? `Мой баланс · ${format(user.points)} б.` : "Личный кабинет"}</span>
                    <ArrowUpRight size={18} aria-hidden="true" />
                  </span>
                </button>
              </section>
              {!parent && <StartGuide
                submitted={Boolean(personal?.submissions.length)}
                limit={config.weekly_limit}
              />}
              <section className="catalog-heading" id="mission-catalog">
                <h2>{parent ? "Выберите задание" : "Что хочешь снять?"}</h2>
                <p>
                  {parent ? "Выбирайте любые интересные миссии — участвовать можно в удобном для Вас темпе." : `До ${config.weekly_limit} роликов в неделю на все миссии вместе. Неделя — с понедельника по воскресенье, по Москве.`}
                </p>
                <div
                  className="mission-filters"
                  role="group"
                  aria-label="Сложность миссий"
                >
                  {[
                    ["all", "Все миссии"],
                    ["simple", "Простые"],
                    ["complex", "Сложные"],
                  ].map(([id, label]) => (
                    <button
                      key={id}
                      className={missionFilter === id ? "active" : ""}
                      aria-pressed={missionFilter === id}
                      onClick={() => setMissionFilter(id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </section>
              {parent && <div className="notice">В каждой миссии можно поучаствовать один раз. Если мы попросим что-то уточнить, Вы сможете дополнить решение и отправить его снова.</div>}
              {!missions.length && <Empty icon={Target} title="Миссии скоро появятся">Мы готовим новые идеи для участия. Скоро они появятся здесь!</Empty>}
              {!!missions.length && !visibleMissions.length && (
                <div className="empty"><p>Миссий такой сложности пока нет.</p><button className="secondary" onClick={() => setMissionFilter("all")}>Все миссии</button></div>
              )}
              <div className="mission-grid">
                {visibleMissions.map((mission) => {
                    const i = missions.indexOf(mission);
                    const progress = participation.get(mission.id);
                    const blocked = parent && !!(progress?.approved || progress?.pending);
                    return (
                      <article
                        className={"mission-card tone-" + (i % 5)}
                        key={mission.id}
                      >
                        <div className="card-top">
                          <span className="mission-kind">
                            {mission.difficulty === "complex"
                              ? "Сложная миссия"
                              : "Простая миссия"}
                          </span>
                        </div>
                        <h3>{mission.title}</h3>
                        {mission.deadline && <small className="mission-deadline">До {date(mission.deadline)} МСК</small>}
                        <p>{missionTeaser(mission)}</p>
                        <div className="mission-reward">
                          <strong>{mission.base} баллов</strong>
                          <span>{parent ? "за участие в миссии" : "за принятый ролик"}</span>
                          {!parent && <small>
                            Ещё до{" "}
                            {Math.max(
                              mission.bonus1,
                              mission.bonus2,
                              mission.bonus3,
                            )}{" "}
                            баллов — за просмотры за 14 дней
                          </small>}
                        </div>
                        <div className="card-actions">
                          <MissionStatus progress={progress} parent={parent} />
                          <button className="secondary" onClick={() => setModal({ type: "details", mission })}>
                            {blocked ? "Моё участие" : parent && progress?.rejected ? "Уточнить решение" : "Участвовать"}
                          </button>
                        </div>
                      </article>
                    );
                  })}
              </div>
              <div className="how-strip">
                <div>
                  <h3>На что потратить баллы?</h3>
                  <p>
                    {products.find((p) => p.id === "ozon")
                      ? `Сертификат Ozon: ${format(products.find((p) => p.id === "ozon")!.price)} баллов. Условия обмена и наличие — в карточке подарка.`
                      : "В маркете — подарки за баллы. У каждого указаны цена, наличие и условия обмена."}
                  </p>
                </div>
                <button
                  className="secondary"
                  onClick={() => navigate("market")}
                >
                  Посмотреть подарки
                </button>
              </div>
            </>
          )}
          {tab === "profile" && (
            <>
              <PageTitle
                eyebrow="ЛИЧНАЯ ТЕРРИТОРИЯ"
                title={
                  user
                    ? `${parent ? "Здравствуйте" : "Привет"}, ${user.name.split(" ")[0]}!`
                    : "Личный кабинет"
                }
                text={user ? (parent ? "Родитель" : "Ученик") : "Баллы, миссии и подарки — всё под рукой."}
              >
                {user && <p className="profile-welcome">Добро пожаловать в амбассадорскую программу Фоксфорда! {parent ? "Выполняйте задания, копите баллы и обменивайте их на призы в разделе «Маркет»." : "Выполняй задания, копи баллы и обменивай их на призы в разделе «Маркет»."}</p>}
              </PageTitle>

              {user && ["admin", "moderator"].includes(user.role) && (
                <button
                  className="secondary owner-access"
                  onClick={() => navigate("admin")}
                >
                  <ShieldCheck size={18} />
                  Открыть админку
                </button>
              )}
              {!user ? (
                <LoginCard open={openTelegram} />
              ) : (
                <>
                  <div className="profile-grid">
                    <section className="balance-card">
                      <span>{parent ? "Ваши баллы" : "Твои баллы"}</span>
                      <h2>
                        {format(user.points)} <small>баллов</small>
                      </h2>
                      <button onClick={() => navigate("market")}>
                        Выбрать подарок <ShoppingBag size={18} />
                      </button>
                      {!parent && <div className="balance-progress">
                        <button onClick={() => navigate("top")}>
                          <Crown size={17} />
                          {user.top_at ? "Топ-Амбассадор · статус получен" : "До статуса Топ-Амбассадора"}
                          <ChevronRight size={16} />
                        </button>
                        {[
                          ["Принятые ролики", user.accepted, config.top_videos],
                          ["Просмотры", user.views, config.top_views],
                        ].map(([label, value, goal]) => (
                          <label key={label}>
                            <span>{label}<b>{format(value)} / {format(goal)}</b></span>
                            <progress value={Math.min(value, goal)} max={goal} />
                          </label>
                        ))}
                      </div>}
                    </section>
                    {parent && <ParentLevel earned={personal.parent_earned || 0} />}
                    <section className="panel profile-videos">
                      <h3>
                        {parent ? "Ваши задания" : "Твои видео"} <Film size={19} />
                      </h3>
                      <div className="video-counts">
                        {[
                          ["approved", "Принято"],
                          ["rejected", "Нужно уточнить"],
                          ["pending", "На проверке"],
                        ].map(([s, l]) => (
                          <div key={s}>
                            <strong>
                              {s === "approved"
                                ? user.accepted
                                : personal.video_counts[s]}
                            </strong>
                            <span>{l}</span>
                          </div>
                        ))}
                      </div>
                    </section>
                  </div>
                  <ProfileSection title={parent ? "Мои задания" : "Мои ролики"} collapsible>
                    <button className="text-button profile-new" onClick={() => navigate("missions")}>
                      <Plus size={17} />{parent ? "Выбрать задание" : "Новый ролик"}
                    </button>
                    {personal.submissions.length ? (
                      <div className="record-list">
                        {personal.submissions.map((s: Row) => (
                          <div className="record" key={s.id}>
                            <IconBox>
                              <Film size={20} />
                            </IconBox>
                            <div className="record-content">
                              <b>{s.mission_title}</b>
                              {s.url && <a href={s.url} target="_blank" rel="noreferrer">Открыть публикацию <ExternalLink size={12} /></a>}
                              {s.comment && <small>{s.comment}</small>}
                              {s.attachment_id && <ProofPhoto id={s.attachment_id} />}
                              <small>Отправлено {date(s.created_at)} МСК</small>
                              {s.reason && <small>Комментарий к проверке: {s.reason}</small>}
                              {parent && s.status === "approved" && !!s.reach_enabled && <small>{s.reach_settled ? `Бонус за охваты: ${s.views_bonus} баллов` : `Итоги по охватам — с ${date(s.payout_due_at)} МСК`}</small>}
                              {!parent && s.status === "approved" && (
                                <small>
                                  {s.views === null
                                    ? `Итоговая проверка с ${date(s.payout_due_at)} МСК`
                                    : `${format(s.views)} просмотров · бонус ${s.views_bonus} баллов`}
                                </small>
                              )}
                            </div>
                            <div className="record-end">
                              <StatusBadge status={s.status} />
                              {s.status === "approved" && (s.base_paid || s.views !== null) ? (
                                <strong>
                                  +{s.base + (s.views_bonus || 0)}
                                </strong>
                              ) : null}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <Empty title={parent ? "Здесь появятся Ваши миссии" : "Здесь появятся твои ролики"}>
                        {parent ? "Выберите интересную миссию и поделитесь результатом — мы подскажем, что приложить." : "Выбери миссию и отправь первую ссылку на проверку."}
                      </Empty>
                    )}
                  </ProfileSection>
                  <ProfileSection title="Мои подарки" collapsible={personal.orders.length > 0}>
                    {personal.orders.length ? (
                      personal.orders.map((o: Row) => (
                        <div className="record" key={o.id}>
                          <IconBox tone="orange">
                            <Gift size={20} />
                          </IconBox>
                          <div className="record-content">
                            <b>{o.product_name}</b>
                            <small>
                              {date(o.created_at)} МСК · {format(o.price)}{" "}
                              баллов
                            </small>
                            {o.delivery && (
                              <p className="delivery">{o.delivery}</p>
                            )}
                          </div>
                          <StatusBadge status={o.status} order />
                        </div>
                      ))
                    ) : (
                      <Empty icon={Gift} title="Первый подарок ещё впереди">
                        {parent ? "Участвуйте в миссиях и выбирайте подарки за накопленные баллы." : "Копи баллы за ролики и заглядывай в маркет."}
                      </Empty>
                    )}
                  </ProfileSection>
                  <ProfileSection title="История баллов" collapsible={personal.ledger.length > 0}>
                    {personal.ledger.length ? (
                      personal.ledger.map((l: Row) => (
                        <div className="record compact" key={l.id}>
                          <div className="record-content">
                            <b>{l.label.replace(/^Задание принято: /,"Участие в миссии: ").replace(/^Ролик принят$/,"Участие с роликом").replace(/^За выполненное задание$/,"За участие в миссии")}</b>
                            <small>{date(l.created_at)} МСК</small>
                          </div>
                          <strong className={l.amount > 0 ? "positive" : ""}>
                            {l.amount > 0 ? "+" : ""}
                            {format(l.amount)}{" "}
                            {l.currency === "points"
                              ? "б."
                              : l.currency === "bonuses"
                                ? "бонусов"
                                : "вращ."}
                          </strong>
                        </div>
                      ))
                    ) : (
                      <p className="muted">
                        {parent ? "Здесь будет история Ваших баллов: за участие в миссиях, бонусы и подарки." : "Здесь будет видно, как пополняется твоя копилка и на какие подарки ты обменял баллы."}
                      </p>
                    )}
                  </ProfileSection>
                </>
              )}
              <ProfileHelp parent={parent} weeklyLimit={config.weekly_limit} topVideos={config.top_videos}
                topViews={config.top_views} chat={config.support_chat_url} />
            </>
          )}
          {tab === "market" && (
            <>
              <PageTitle
                eyebrow="ПОДАРКИ ЗА УЧАСТИЕ"
                title="Маркет подарков"
              />
              <div className="market-balance">
                <Sparkles size={22} />
                <span>{parent ? "Ваши баллы" : "Твои баллы"}</span>
                <strong>{user ? format(user.points) : "—"}</strong>
                <span>баллов</span>
                {!user && (
                  <button className="text-button" onClick={openTelegram}>
                    Войти через Telegram
                  </button>
                )}
              </div>
              {!products.length && <Empty icon={Gift} title="Подарки скоро появятся">Мы готовим подарки для участников. Загляните сюда чуть позже!</Empty>}
              <div className="product-grid market-catalog">
                {products.map((p) => (
                    <Product
                      key={p.id}
                      product={p}
                      user={user}
                      updating={syncing || !!syncError}
                      redeem={() => {
                        if (requireUser())
                          setModal({ type: "redeem", product: p });
                      }}
                    />
                  ))}
              </div>
              {!parent && <div className="market-footnote">
                <span>
                  Техника достаётся первому, кто оформит обмен при выполнении
                  всех условий. Статус не гарантирует наличие приза.
                </span>
                <button className="text-button" onClick={() => navigate("top")}>
                  Как получить топ-статус <ChevronRight size={16} />
                </button>
              </div>}
            </>
          )}
          {!parent && tab === "top" && (
            <>
              <PageTitle
                eyebrow="СОЗДАВАЙ БОЛЬШЕ. ПОЛУЧАЙ БОЛЬШЕ."
                title="Топ-Амбассадор"
                text="Выполни два условия — и получи постоянный доступ к разделу техники в маркете."
              />
              <section className="top-hero">
                <div className="crown-disc">
                  <Crown size={72} strokeWidth={1.4} />
                  <Sparkles className="floating-spark" />
                </div>
                <Badge tone="white">
                  {user?.top_at ? "СТАТУС У ТЕБЯ" : "ОСОБЫЙ СТАТУС"}
                </Badge>
                <h2>
                  {user?.top_at
                    ? "Ты — Топ-Амбассадор!"
                    : "Открой технику в маркете"}
                </h2>
                <p>
                  Достигни обоих показателей ниже. Учитываются принятые ролики и
                  подтверждённые просмотры за первые 14 дней.
                  <br />
                  Прогресс копится за всё время участия.
                </p>
              </section>
              <div className="progress-grid">
                <Progress
                  title="Принятые ролики"
                  value={user?.accepted || 0}
                  goal={config.top_videos}
                  icon={Film}
                />
                <Progress
                  title="Подтверждённые просмотры"
                  value={user?.views || 0}
                  goal={config.top_views}
                  icon={Play}
                />
              </div>
              <div className="panel info-grid">
                <div>
                  <ShieldCheck />
                  <h3>Статус остаётся с тобой</h3>
                  <p>
                    Обмен подарков и обнуление баллов не влияют на твой статус и
                    накопленный прогресс.
                  </p>
                </div>
                <div>
                  <Gift />
                  <h3>Открывает раздел техники</h3>
                  <p>
                    Для обмена нужны статус, достаточный баланс и наличие
                    подарка в маркете.
                  </p>
                </div>
              </div>
            </>
          )}
          {!parent && <div hidden={tab !== "wheel"}>
              <PageTitle
                eyebrow="ЕЩЁ НЕМНОГО УДАЧИ"
                title="Колесо баллов"
                text={parent ? "Испытайте удачу! Для вращения подойдут баллы за участие в миссиях. Выигрыш пополнит Вашу копилку." : "Испытай удачу! Вращай колесо за баллы из своей копилки. Выигрыш вернётся на тот же баланс."}
              />
              <div className="wheel-layout">
                <section className="panel wheel-panel">
                  <Badge tone="purple">
                    До{" "}
                    {Math.max(
                      ...(wheelSnapshot || config.wheel_prizes).map(
                        (p: WheelPrize) => p.points,
                      ),
                    )}{" "}
                    баллов за вращение
                  </Badge>
                  <Wheel
                    ref={wheel}
                    prizes={wheelSnapshot || config.wheel_prizes}
                    spinning={spinning}
                    winner={winningIndex}
                  />
                  <div className={`wheel-result${win !== null && win > 0 ? " win" : " muted"}`} role="status" aria-live="polite" aria-atomic="true">
                    {win !== null
                      ? win > 0 ? `+${win} баллов в ${parent ? "Вашу" : "твою"} копилку!` : "В этот раз без баллов"
                      : spinning ? "Ещё немного — и узнаем результат…" : (parent ? "Нажмите на кнопку — пусть Вам повезёт!" : "Нажми на кнопку — пусть тебе повезёт!")}
                  </div>
                  <button
                    className="wide"
                    disabled={
                      spinning || syncing || !!syncError ||
                      !config.wheel_enabled ||
                      (!!user &&
                        user.free_spins < 1 &&
                        user.points < config.spin_cost)
                    }
                    onClick={spin}
                  >
                    {spinning ? (
                      <>
                        <LoaderCircle className="spinner" size={18} />
                        Колесо вращается
                      </>
                    ) : config.wheel_enabled ? (
                      !user ? (
                        "Войти, чтобы вращать"
                      ) : user.free_spins ? (
                        "Использовать бесплатное вращение"
                      ) : user.points < config.spin_cost ? (
                        "Недостаточно баллов"
                      ) : (
                        `Вращать за ${config.spin_cost} баллов`
                      )
                    ) : (
                      "Скоро запустим колесо"
                    )}
                  </button>
                  <p className="small muted">
                    {config.wheel_enabled
                      ? "Выигрыш сразу поступает на общий баланс. Размер сектора не показывает вероятность выигрыша."
                      : "Сейчас вращения закрыты. Когда администратор запустит колесо, здесь появится доступная попытка."}
                  </p>
                </section>
                <div>
                  <section className="panel">
                    <h3>Баллы и бесплатные попытки</h3>
                    <div className="record compact">
                      <span>Баллы в копилке</span>
                      <strong>{user ? format(user.points) : "—"}</strong>
                    </div>
                    <div className="record compact">
                      <span>Бесплатные вращения</span>
                      <strong>{user ? format(user.free_spins) : "—"}</strong>
                    </div>
                    <p className="small muted">
                      Сначала используется бесплатное вращение. Если попыток
                      нет, стоимость вращения спишется с общего баланса.
                    </p>
                  </section>
                  <section className="panel">
                    <IconBox tone="orange">
                      <Users />
                    </IconBox>
                    <h3>Как получить баллы</h3>
                    <p>
                      {!parent && config.referral_enabled
                        ? `Пригласи друга. Когда завершится итоговая проверка его первого принятого ролика, получишь ${config.referral_bonus} баллов на общий баланс.`
                        : "Скоро здесь появятся новые способы пополнить копилку."}
                    </p>
                    <button
                      className="secondary wide"
                      disabled={!config.referral_enabled}
                      onClick={async () => {
                        if (!requireUser()) return;
                        const link = `https://t.me/${pub.bot_username}?startapp=ref_${user.id}`;
                        try {
                          await navigator.clipboard.writeText(link);
                          setToast("Ссылка скопирована");
                        } catch {
                          setModal({ type: "share", link });
                        }
                      }}
                    >
                      <Copy size={17} />
                      Скопировать приглашение
                    </button>
                    {!parent && config.free_spins_per_video > 0 && (
                      <p className="small">
                        За каждый принятый ролик — {config.free_spins_per_video}{" "}
                          бесплатных вращений после итоговой проверки.
                      </p>
                    )}
                  </section>
                </div>
              </div>
          </div>}
          {tab === "admin" &&
            (user?.role === "admin" || user?.role === "moderator" ? (
              <Admin
                user={user}
                onError={setError}
                onSuccess={setToast}
                refreshPublic={refresh}
              />
            ) : (
              <>
                <PageTitle
                  eyebrow="УПРАВЛЕНИЕ КЛУБОМ"
                  title="Админка"
                  text="Миссии, ролики, подарки и правила — в одном месте."
                />
                <section className="panel">
                  <Empty
                    icon={ShieldCheck}
                    title={
                      user
                        ? "Нужен доступ администратора"
                        : "Войдите через Telegram"
                    }
                  >
                    {user
                      ? "Доступ проверяется по вашему Telegram ID."
                      : "Откройте приложение в боте с аккаунта владельца."}
                  </Empty>
                  {!user && (
                    <button className="wide" onClick={openTelegram}>
                      <Send size={18} />
                      Открыть в Telegram
                    </button>
                  )}
                </section>
              </>
            ))}
          <footer>
            <span>Фоксфорд · Клуб амбассадоров</span>
            <button
              className="text-button"
              onClick={() => setModal({ type: "rules" })}
            >
              Правила участия
            </button>
            <span>
              Всё получается, когда интересно <Sparkles size={13} />
            </span>
          </footer>
        </main>
      </div>
      <nav className="mobile-nav" aria-label="Разделы клуба">
        {visibleTabs.map((t) => (
          <button
            key={t.id}
            className={tab === t.id ? "active" : ""}
            aria-current={tab === t.id ? "page" : undefined}
            onClick={() => navigate(t.id)}
          >
            <t.icon size={21} />
            <span>{t.short}</span>
          </button>
        ))}
      </nav>
      {toast && (
        <div className="toast" role="status">
          <CheckCircle2 size={20} />
          {toast}
        </div>
      )}
      {modal && (
        <Modal key={modal.type}
          title={
            modal.type === "details"
              ? modal.mission.title
              : modal.type === "submit"
                ? (parent ? "Отправить задание" : "Отправить ролик")
                : modal.type === "redeem"
                  ? "Забираем подарок?"
                  : modal.type === "rules"
                    ? "Как всё устроено"
                    : modal.type === "share"
                      ? (parent ? "Ваше приглашение" : "Твоё приглашение")
                      : "Клуб ждёт в Telegram"
          }
          close={() => { if (!actionLock.current) setModal(null); }}
        >
          {error && (
            <div className="alert" role="alert">
              {error}
            </div>
          )}
          {modal.type === "login" && <LoginCard open={openTelegram} />}
          {modal.type === "share" && (
            <Field label="Ссылка для друга">
              <input
                readOnly
                value={modal.link}
                onFocus={(e) => e.target.select()}
              />
            </Field>
          )}
          {modal.type === "details" && (
            <>
              <Badge tone="purple">
                {modal.mission.difficulty === "complex"
                  ? "Сложная миссия"
                  : "Простая миссия"}
              </Badge>
              <MissionStatus progress={currentParticipation} parent={parent} />
              <RichText text={modal.mission.description} />
              {modal.mission.deadline && <p className="notice">Участвовать можно до {date(modal.mission.deadline)} МСК.</p>}
              {(!parent || modal.mission.proof_type === "link") && <p>{platformHint(modal.mission)}</p>}
              <RewardTable mission={modal.mission} />
              {parent && currentParticipation?.rejected && !closedForParent ? <p>{reviewNote ? <>Комментарий к проверке: <strong>{reviewNote}</strong></> : "Посмотрите комментарий к проверке в личном кабинете."} Вы можете уточнить решение и отправить его ещё раз.</p> : null}
              {closedForParent ? (
                <>
                  <p>Вы уже отправляли решение на эту миссию. Поучаствуйте в других активностях!</p>
                  <button className="wide" onClick={() => setModal(null)}>Вернуться к миссиям</button>
                </>
              ) : (
                <button className="wide" onClick={() => {
                  if (requireUser()) setModal({ type: "submit", mission: modal.mission, key: requestKey() });
                }}>
                  {parent ? (currentParticipation?.rejected ? "Отправить уточнение" : "Отправить решение") : (currentParticipation ? "Отправить новый ролик" : "Отправить ролик")}
                </button>
              )}
            </>
          )}
          {modal.type === "submit" && (
            <Submit
              mission={modal.mission}
              busy={busy || syncing || !!syncError}
              submit={(data) =>
                action(
                  async () => { const {file,...fields}=data; if(file) { if(modal.uploadFile!==file){modal.uploadFile=file;modal.uploadKey=requestKey();} fields.attachment_id=await uploadScreenshot(file,modal.uploadKey); } return api("/submissions", fields, modal.key); },
                  parent ? "Задание отправлено на проверку" : "Ролик отправлен на проверку",
                )
              }
            />
          )}
          {modal.type === "redeem" && (
            <>
              <div className="redeem-summary">
                <Gift size={40} />
                <h3>{modal.product.name}</h3>
                <p>
                  После оформления спишется{" "}
                  <b>{format(modal.product.price)} баллов</b>, а подарок будет
                  зарезервирован {parent ? "за Вами" : "за тобой"}.
                </p>
              </div>
              <button
                className="wide"
                disabled={busy || syncing || !!syncError}
                onClick={() =>
                  action(
                    () => redeem(modal.product),
                    "Подарок зарезервирован!",
                  )
                }
              >
                {busy ? "Оформляем…" : "Подтвердить обмен"}
              </button>
            </>
          )}
          {modal.type === "rules" && parent && <div className="rich-text"><p>Выберите интересную миссию и поделитесь результатом. В её описании подскажем, что приложить: комментарий, ссылку или скриншот.</p><p>Участвуйте в удобном для Вас темпе, без ограничений по дням и неделям. Каждую миссию можно пройти один раз. Если попросим что-то уточнить, Вы сможете дополнить решение и отправить его снова.</p><p>Баллы за участие появятся после проверки. В некоторых миссиях есть дополнительный бонус за охваты — его добавит администратор через 14 дней после отправки решения. Все условия указаны в миссии.</p><p>Накопленные баллы можно обменять на подарки в маркете.</p></div>}
          {modal.type === "rules" && !parent && (
            <>
              <div className="steps">
                {[
                  [
                    "Выбери идею",
                    "Открой миссию и внимательно прочитай требования.",
                  ],
                  [
                    "Сними и опубликуй",
                    "Открытый профиль, хештег #Фоксфорд и связь с учёбой.",
                  ],
                  [
                    "Отправь ссылку",
                    `До ${config.weekly_limit} видео в неделю на все миссии вместе.`,
                  ],
                  [
                    "Забирай баллы",
                    "Баллы за участие и бонус за просмотры появятся вместе после итоговой проверки — не раньше чем через 14 дней после отправки ролика. Для бонуса учитываем просмотры за первые 14 дней после публикации.",
                  ],
                ].map(([title, text], i) => (
                  <div key={title}>
                    <span>{i + 1}</span>
                    <div>
                      <h3>{title}</h3>
                      <p>{text}</p>
                    </div>
                  </div>
                ))}
              </div>
              <p>
                Копи баллы для подарков. За {config.top_videos} принятых роликов
                и {format(config.top_views)} просмотров получишь постоянный
                статус топ-амбассадора.
              </p>
            </>
          )}
        </Modal>
      )}
    </div>
  );
}

function PageTitle({
  eyebrow,
  title,
  text,
  children,
}: {
  eyebrow: string;
  title: string;
  text?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="page-title">
      <div className="eyebrow muted">{eyebrow}</div>
      <h1>{title}</h1>
      {text && <p>{text}</p>}
      {children}
    </div>
  );
}
function LoginCard({ open }: { open: () => void }) {
  return (
    <section className="login-card">
      <div>
        <IconBox tone="purple">
          <Send />
        </IconBox>
        <h3>Войди через бота</h3>
        <p>
          Нажми «Открыть в Telegram», затем кнопку «Открыть клуб» в меню бота.
          Telegram выполнит вход — отдельный пароль не нужен.
        </p>
      </div>
      <button onClick={open}>
        <Send size={17} />
        Открыть в Telegram
      </button>
    </section>
  );
}
function Progress({
  title,
  value,
  goal,
  icon: Icon,
}: {
  title: string;
  value: number;
  goal: number;
  icon: any;
}) {
  return (
    <section className="panel progress-card">
      <IconBox tone="purple">
        <Icon />
      </IconBox>
      <h3>{title}</h3>
      <div className="progress-count">
        <strong>{format(value)}</strong>
        <span>из {format(goal)}</span>
        {value >= goal && <CheckCircle2 className="positive" />}
      </div>
      <progress max={goal} value={Math.min(value, goal)} />
    </section>
  );
}
function Product({
  product: p,
  user,
  updating,
  redeem,
}: {
  product: Row;
  user?: Row;
  updating: boolean;
  redeem: () => void;
}) {
  const eligible =
    user &&
    user.points >= p.price &&
    user.accepted >= p.min_videos &&
    (!p.requires_top || user.top_at);
  const certificateBrand =
    p.id === "ozon" || p.id === "wildberries" ? p.id : undefined;
  const conditions = [
    {
      ok: Boolean(user && user.points >= p.price),
      text: user
        ? `Баланс: ${format(user.points)} из ${format(p.price)} баллов`
        : `Накопить ${format(p.price)} баллов`,
    },
    ...(p.min_videos > 0
      ? [
          {
            ok: Boolean(user && user.accepted >= p.min_videos),
            text: user
              ? `${p.track === "parent" ? "Принято заданий" : "Принято роликов"}: ${user.accepted} из ${p.min_videos}`
              : `От ${p.min_videos} принятых ${p.track === "parent" ? "заданий" : "роликов"}`,
          },
        ]
      : []),
    ...(p.requires_top
      ? [{ ok: Boolean(user?.top_at), text: "Получить статус Топ-Амбассадор" }]
      : []),
    {
      ok: p.stock > 0,
      text:
        p.stock > 0
          ? `В наличии: ${p.stock}`
          : "Подарок закончился. Ждём пополнение",
    },
  ];
  return (
    <article className="product-card">
      <div
        className={
          "product-art " +
          (p.category === "tech"
            ? "tech"
            : certificateBrand || "other-product")
        }
      >
        {p.image_id ? <img className="catalog-photo" src={appPath("/api/catalog-images/")+p.image_id} alt={p.name} loading="lazy" /> : p.kind && !["tech","certificate"].includes(p.kind) ? <div className="gift-category"><Gift size={44} /><span>{({merch:"Мерч",foxies:"Фоксики на платформе",promo:"Промокод",other:"Подарок"} as Row)[p.kind]}</span></div> : p.category === "tech" ? (
          <>
            <div className="earbuds">
              <i />
              <i />
            </div>
            <div className="earbuds-case" />
          </>
        ) : (
          <>
            <span className="gift-brand">
              {certificateBrand === "wildberries" ? "WB" : certificateBrand || "ПОДАРОК"}
            </span>
            <span className="gift-denomination">
              {certificateBrand ? <>500 <small>₽</small></> : "Сертификат"}
            </span>
            <Gift className="gift-watermark" size={100} />
          </>
        )}
        {!!p.requires_top && (
          <span className="product-lock">
            <Crown size={15} />
            Для топ-амбассадоров
          </span>
        )}
      </div>
      <div className="product-body">
        <h3>{p.name}</h3>
        <p>{p.description}</p>
        <div className="price-line">
          <strong>
            {format(p.price)} <small>баллов</small>
          </strong>
          <span>
            {p.stock > 0 ? `Осталось: ${p.stock}` : "Ждём пополнение"}
          </span>
        </div>
        <details className="gift-details">
          <summary>Условия обмена</summary>
          <ul className="gift-conditions">
          {conditions.map((c) => (
            <li key={c.text} className={c.ok ? "met" : ""}>
              {c.ok ? <CheckCircle2 size={16} /> : <CircleDashed size={16} />}
              <span>{c.text}</span>
            </li>
          ))}
          </ul>
        </details>
        <button
          className="wide"
          disabled={updating || p.stock <= 0 || (!!user && !eligible)}
          onClick={redeem}
        >
          {p.stock <= 0 ? (
            "Подарки закончились"
          ) : !user ? (
            "Войти для обмена"
          ) : p.requires_top && !user.top_at ? (
            <>
              <LockKeyhole size={16} />
              Нужен топ-статус
            </>
          ) : user && !eligible ? (
            user.points < p.price ? `Осталось накопить ${format(p.price - user.points)} баллов` : `Принято ${user.accepted} из ${p.min_videos} ${p.track === "parent" ? "заданий" : "роликов"}`
          ) : (
            "Обменять баллы"
          )}
        </button>
      </div>
    </article>
  );
}
type Participation = { approved: number; pending: number; rejected: number };

function MissionStatus({ progress, parent }: { progress?: Participation; parent: boolean }) {
  if (!progress) return null;
  const { approved, pending, rejected } = progress;
  const badges = parent
    ? [approved ? ["green", "Миссия выполнена"] : pending ? ["purple", "На проверке"] : ["red", "Нужно уточнить"]]
    : [
        ...(approved ? [["green", `Принято роликов: ${approved}`]] : []),
        ...(pending ? [["purple", `На проверке: ${pending}`]] : []),
        ...(rejected ? [["red", `Нужно уточнить: ${rejected}`]] : []),
      ];
  return <div className="participation-status">
    {badges.map(([tone, label]) => <Badge key={tone} tone={tone}>{label}</Badge>)}
  </div>;
}

const platformNames: Record<string, string> = {
  tiktok: "TikTok", youtube: "YouTube / Shorts", vk: "ВКонтакте", telegram: "Telegram",
  instagram: "Instagram / Reels", rutube: "Rutube", dzen: "Дзен", other: "другие сайты",
};
function platformHint(mission: Row) {
  const platforms: string[] = typeof mission.platforms === "string" ? JSON.parse(mission.platforms) : mission.platforms || [];
  return platforms.length ? "Площадки для этой миссии: " + platforms.map(p => platformNames[p] || p).join(", ") + "." : "Для этой миссии подойдёт любая площадка с открытой ссылкой на публикацию.";
}

function ProfileSection({ title, collapsible, children }: { title: string; collapsible: boolean; children: React.ReactNode }) {
  if (!collapsible) return <section className="panel"><h3>{title}</h3>{children}</section>;
  return <details className="panel profile-section">
    <summary><h3>{title}</h3><ChevronDown size={20} aria-hidden="true" /></summary>
    {children}
  </details>;
}

function ProofPhoto({ id }: { id: string }) {
  const [visible, setVisible] = useState(false);
  return <div>
    <button className="text-button" aria-expanded={visible} onClick={() => setVisible(!visible)}>
      {visible ? "Скрыть фото" : "Показать фото"}
    </button>
    {visible && <Attachment id={id} />}
  </div>;
}

function ParentLevel({ earned }: { earned: number }) {
  const next = parentLevelThresholds.findIndex(threshold => threshold > earned);
  const level = next < 0 ? parentLevelThresholds.length : next;
  const target = parentLevelThresholds[next];
  const start = parentLevelThresholds[level - 1];
  return <section className="panel parent-level">
    <div><Badge tone="purple"><Star size={16} />Уровень {level} из {parentLevelThresholds.length}</Badge></div>
    <h3>Ваш уровень участия</h3>
    <p>Накоплено за всё время <strong>{format(earned)} баллов</strong></p>
    {next < 0 ? <p>Вы достигли максимального уровня!</p> : <>
      <progress aria-label="Прогресс до следующего уровня" value={earned - start} max={target - start} />
      <p>До уровня {level + 1} осталось <strong>{format(target - earned)} баллов</strong>.</p>
    </>}
    <small>Обмен подарков не снижает прогресс уровня.</small>
  </section>;
}

function RewardTable({ mission: m }: { mission: Row }) {
  const parent = m.track === "parent";
  if (parent && !m.reach_table) return <div className="notice reward-note"><p>За участие — {m.base} баллов в Вашу копилку после проверки.</p>{!!m.reach_enabled && <><p>Бонус за охваты проверим через 14 дней после отправки решения.</p><p>{m.reach_terms}</p></>}</div>;
  const metric = parent ? "охватов" : "просмотров";
  return (
    <div className="reward-table">
      <h3>{parent ? "Баллы за участие и охваты" : "Сколько баллов получишь"}</h3>
      {[
        [parent ? "За принятое задание" : "За участие с роликом", m.base],
        [`500–1 999 ${metric}`, "+" + m.bonus1],
        [`2 000–4 999 ${metric}`, "+" + m.bonus2],
        [`5 000 и больше ${metric}`, "+" + m.bonus3],
      ].map(([label, value]) => (
        <div key={label}>
          <span>{label}</span>
          <b>{value}</b>
        </div>
      ))}
      <small>
        {parent ? "Учитываем один бонус по достигнутому диапазону. До 500 охватов бонуса нет. Итоги подведём через 14 дней после отправки решения." : "Один бонус за просмотры в первые 14 дней. До 500 просмотров бонуса нет."}
      </small>
      {parent && m.reach_terms && <p>{m.reach_terms}</p>}
    </div>
  );
}
function Submit({
  mission,
  busy,
  submit,
}: {
  mission: Row;
  busy: boolean;
  submit: (data: Row) => void;
}) {
  const [url, setUrl] = useState(""),
    [published, setPublished] = useState(""),
    [confirmed, setConfirmed] = useState(false);
  const [comment,setComment] = useState("");
  const [file,setFile] = useState<File | null>(null);
  if (mission.track === "parent") return <form onSubmit={e=>{e.preventDefault();submit({mission_id:mission.id,url,comment,confirmed,file});}}>
    <p className="form-mission">{mission.title}</p>{mission.deadline && <p>Решение можно отправить до {date(mission.deadline)} МСК.</p>}{!!mission.reach_enabled && <p>В этой миссии есть бонус за охваты. {mission.reach_terms && <>Условия: {mission.reach_terms}.</>} Итоги подведём через 14 дней после отправки решения.</p>}<p>За участие — {mission.base} баллов после проверки. Видео понадобится, только если оно указано в условиях миссии.</p>
    {mission.proof_type === "link" && <Field label="Ссылка на выполненное задание" hint={platformHint(mission)}><input type="url" required value={url} onChange={e=>setUrl(e.target.value)} placeholder="https://…" /></Field>}
    <Field label="Ваш результат"><textarea maxLength={2000} rows={4} value={comment} onChange={e=>setComment(e.target.value)} placeholder="Поделитесь результатом — нам будет приятно узнать подробности" /></Field>
    <Field label={mission.proof_type === "screenshot" ? "Скриншот — обязательно" : "Скриншот — по желанию"} hint="PNG, JPEG или WebP, исходный файл до 8 МБ. Большие изображения сожмём перед отправкой."><input type="file" accept="image/png,image/jpeg,image/webp" required={mission.proof_type === "screenshot"} onChange={e=>setFile(e.target.files?.[0] || null)} /></Field>
    <Toggle label="Мой результат соответствует условиям миссии" checked={confirmed} onChange={setConfirmed} />
    <p className="small muted">Если понадобится что-то уточнить, Вы сможете дополнить решение и отправить его снова. За одну миссию баллы можно получить один раз.</p>
    <button className="wide" disabled={busy || !confirmed}>{busy ? "Отправляем…" : "Отправить на проверку"}</button>
  </form>;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit({
          mission_id: mission.id,
          url,
          published_at: new Date(published).toISOString(),
          confirmed,
        });
      }}
    >
      <p className="form-mission">{mission.title}</p>{mission.deadline && <p>Решение можно отправить до {date(mission.deadline)} МСК.</p>}
      <ol className="submit-checklist">
        <li>Ролик уже опубликован в открытом профиле на выбранной платформе.</li>
        <li>В описании есть #Фоксфорд, требования миссии выполнены.</li>
        <li>Скопируй полную ссылку на ролик и укажи время публикации.</li>
      </ol>
      <Field
        label="Ссылка на опубликованный ролик"
        hint={platformHint(mission)}
      >
        <input
          type="url"
          required
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://…"
        />
      </Field>
      <Field
        label="Дата и время публикации"
        hint="Укажи время в часовом поясе устройства. От публикации считаем 14 дней просмотров."
      >
        <input
          type="datetime-local"
          required
          value={published}
          onChange={(e) => setPublished(e.target.value)}
        />
      </Field>
      <Toggle
        label="Требования миссии выполнены, профиль открыт и хештег #Фоксфорд добавлен"
        checked={confirmed}
        onChange={setConfirmed}
      />
      <p className="small muted">
        После отправки ролик появится в кабинете со статусом «На проверке».
        Баллы за участие и бонус за просмотры появятся вместе после итоговой проверки — не раньше чем через 14 дней после отправки. Если что-то не подойдёт, расскажем почему.
      </p>
      <button className="wide" disabled={busy || !confirmed}>
        {busy ? "Отправляем…" : "Отправить на проверку"}
      </button>
    </form>
  );
}

createRoot(document.getElementById("root")!).render(<App />);

function missionTeaser(m: Row) {
  return m.description.split("\n")[0];
}
function StartGuide({
  submitted,
  limit,
}: {
  submitted: boolean;
  limit: number;
}) {
  return (
    <details className="start-guide" open={!submitted}>
      <summary>
        <span>
          {submitted
            ? "Напомнить правила участия"
            : "Первый раз в клубе? Начни здесь"}
        </span>
        <ChevronDown size={20} />
      </summary>
      <ol>
        <li>
          <b>Выбери миссию</b>
          <p>
            Нажми «Участвовать». В карточке миссии увидишь, что снять и сколько баллов можно получить.
          </p>
        </li>
        <li>
          <b>Опубликуй ролик</b>
          <p>
            Выбранная платформа, открытый профиль, #Фоксфорд. Затем отправь нам ссылку. До{" "}
            {limit} видео в неделю.
          </p>
        </li>
        <li>
          <b>Получи баллы</b>
          <p>
            Через 14 дней после отправки подведём итоги и добавим баллы за
            принятый ролик. Просмотры считаем за первые 14 дней с публикации.
          </p>
        </li>
        <li>
          <b>Выбери подарок</b>
          <p>
            Накопи баллы и выполни условия в маркете. Оформленный обмен появится
            в кабинете.
          </p>
        </li>
      </ol>
    </details>
  );
}
