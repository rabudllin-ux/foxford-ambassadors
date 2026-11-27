import React, { useEffect, useState } from "react";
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
  BookOpen,
  Music2,
  MessageCircle,
  Lightbulb,
  Send,
  Copy,
  ShieldCheck,
  Settings2,
  Users,
  Package,
  ClipboardCheck,
  Clock3,
  LogOut,
  ExternalLink,
  RefreshCw,
  ChevronDown,
  ChevronRight,
  CheckCircle2,
  AlertCircle,
  History,
  LockKeyhole,
  CalendarClock,
  Pencil,
  LoaderCircle,
  Star,
} from "lucide-react";
import { api, tg, format, date } from "./api";
import "./style.css";
import { Admin } from "./Admin";

type Row = Record<string, any>;
const icons = [Music2, Film, Lightbulb, BookOpen, MessageCircle];
const tabs = [
  { id: "profile", label: "Личный кабинет", short: "Кабинет", icon: UserRound },
  { id: "market", label: "Маркет", short: "Маркет", icon: ShoppingBag },
  { id: "missions", label: "Миссии", short: "Миссии", icon: Target },
  { id: "top", label: "Топ-Амбассадор", short: "Топ", icon: Crown },
  {
    id: "wheel",
    label: "Колесо фоксиков",
    short: "Колесо",
    icon: CircleDashed,
  },
];
const status: Row = {
  pending: "На проверке",
  approved: "Принято",
  rejected: "Отклонено",
  processing: "Готовим подарок",
  delivered: "Выдано",
  cancelled: "Отменено",
};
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
function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: React.ReactNode;
}) {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("keydown", handler);
    const old = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", handler);
      document.body.style.overflow = old;
    };
  }, []);
  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <section
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header>
          <h2>{title}</h2>
          <button className="icon-button" aria-label="Закрыть" onClick={close}>
            <X />
          </button>
        </header>
        {children}
      </section>
    </div>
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
    location.pathname.startsWith("/admin")
      ? "admin"
      : tabs.find((t) => location.pathname === "/app/" + t.id)?.id ||
          "missions",
  );
  const [pub, setPub] = useState<Row | null>(null),
    [personal, setPersonal] = useState<Row | null>(null);
  const [error, setError] = useState(""),
    [authError, setAuthError] = useState(""),
    [toast, setToast] = useState("");
  const [busy, setBusy] = useState(false),
    [modal, setModal] = useState<Row | null>(null);
  const [spinning, setSpinning] = useState(false),
    [rotation, setRotation] = useState(0),
    [win, setWin] = useState<number | null>(null);
  const user = personal?.user;
  async function refresh() {
    const publicResult = await api("/public");
    setPub(publicResult);
    if (tg()?.initData) {
      try {
        setPersonal(await api("/me"));
        setAuthError("");
      } catch (e) {
        setAuthError((e as Error).message);
      }
    }
  }
  useEffect(() => {
    tg()?.ready();
    tg()?.expand();
    tg()?.setHeaderColor?.("#f7f7fa");
    refresh().catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToast(""), 4500);
      return () => clearTimeout(timer);
    }
  }, [toast]);
  useEffect(() => {
    const back = tg()?.BackButton;
    if (modal) {
      back?.show();
      const close = () => setModal(null);
      back?.onClick(close);
      return () => {
        back?.offClick(close);
        back?.hide();
      };
    }
  }, [modal]);
  function navigate(next: string) {
    setTab(next);
    history.replaceState({}, "", next === "admin" ? "/admin" : "/app/" + next);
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
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await fn();
      await refresh();
      setModal(null);
      setToast(success);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function spin() {
    if (!requireUser() || spinning) return;
    setSpinning(true);
    setError("");
    setWin(null);
    try {
      const result = await api("/spin", {}),
        segment = 360 / result.prizes.length;
      setRotation(
        (old) =>
          old +
          1800 +
          ((360 - (result.index + 0.5) * segment - (old % 360) + 360) % 360),
      );
      await new Promise((resolve) => setTimeout(resolve, 4500));
      setWin(result.points);
      tg()?.HapticFeedback?.notificationOccurred("success");
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSpinning(false);
    }
  }
  if (!pub)
    return (
      <div className="loading-screen">
        <Fox />
        <h2>Собираем твои возможности</h2>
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
  const config = pub.settings,
    missions = pub.missions as Row[],
    products = pub.products as Row[];
  const activeTab = tabs.find((t) => t.id === tab);
  const reset = personal?.reset;
  return (
    <div className="layout">
      <aside className="sidebar">
        <a
          className="brand"
          href="/"
          onClick={(e) => {
            e.preventDefault();
            navigate("missions");
          }}
        >
          <Fox />
          <span>
            фоксфорд<small>клуб амбассадоров</small>
          </span>
        </a>
        <div className="sidebar-label">ТВОЯ ТЕРРИТОРИЯ</div>
        <nav>
          {tabs.map((t) => (
            <button
              key={t.id}
              className={tab === t.id ? "active" : ""}
              onClick={() => navigate(t.id)}
            >
              <t.icon size={21} />
              {t.label}
              {tab === t.id && <span className="nav-dot" />}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="club-card">
            <Sparkles size={22} />
            <b>
              Всё получается,
              <br />
              когда интересно
            </b>
            <p>Твои идеи могут больше.</p>
          </div>
          <button className="admin-link" onClick={() => navigate("admin")}>
            <ShieldCheck size={18} />
            Админка
          </button>
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <div className="mobile-brand">
            <Fox />
            <strong>фоксфорд</strong>
          </div>
          <span className="breadcrumb">
            Клуб амбассадоров <ChevronRight size={14} />{" "}
            <b>{tab === "admin" ? "Управление" : activeTab?.label}</b>
          </span>
          <div className="topbar-right">
            <span className="test-label">Клуб создателей</span>
            <button
              className="avatar"
              title="Личный кабинет"
              onClick={() => navigate("profile")}
            >
              {user ? user.name.charAt(0) : <UserRound size={19} />}
            </button>
          </div>
        </header>
        <main>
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
                Баллы для маркета обнулятся <b>{date(reset.due_at)} МСК</b>.
                Статус и прогресс сохранятся.
              </span>
            </div>
          )}
          {tab === "missions" && (
            <>
              <section className="hero">
                <div className="hero-copy">
                  <div className="eyebrow">
                    <span />
                    АМБАССАДОРЫ ФОКСФОРДА
                  </div>
                  <h1>
                    Твои идеи.
                    <br />
                    <span>Твои возможности.</span>
                  </h1>
                  <p>
                    Снимай видео о том, что тебе нравится.
                    <br />
                    Зарабатывай баллы и выбирай подарки.
                  </p>
                  <div className="hero-bottom">
                    <Badge tone="white">
                      <Film size={15} />
                      До {config.weekly_limit} роликов в неделю
                    </Badge>
                    <span>Начни с любой миссии</span>
                  </div>
                </div>
                <div className="hero-art">
                  <div className="orbit orbit-one" />
                  <div className="orbit orbit-two" />
                  <span className="art-star star-one">✦</span>
                  <span className="art-star star-two">✦</span>
                  <div className="fox-disc">
                    <Fox />
                  </div>
                  <div className="art-sticker">
                    <Sparkles size={19} />
                    <b>от 50</b>
                    <small>баллов за ролик</small>
                  </div>
                  <div className="art-pill">
                    <Play size={15} fill="currentColor" />
                    Твой следующий тренд
                  </div>
                </div>
              </section>
              <div className="section-heading">
                <div>
                  <div className="eyebrow muted">СОЗДАВАЙ И ВДОХНОВЛЯЙ</div>
                  <h2>
                    Выбери свою миссию{" "}
                    <span className="count">{missions.length}</span>
                  </h2>
                  <p>Одна идея — первый шаг к большому подарку.</p>
                </div>
                <button
                  className="text-button"
                  onClick={() => setModal({ type: "rules" })}
                >
                  <BookOpen size={17} />
                  Как это работает
                </button>
              </div>
              <div className="mission-grid">
                {missions.map((mission, i) => {
                  const Icon = icons[i % icons.length];
                  return (
                    <article
                      className={"mission-card tone-" + (i % 5)}
                      key={mission.id}
                    >
                      <div className="card-top">
                        <IconBox>
                          <Icon size={25} />
                        </IconBox>
                        <Badge
                          tone={
                            mission.difficulty === "complex" ? "purple" : "soft"
                          }
                        >
                          {mission.difficulty === "complex"
                            ? "Сложная"
                            : "Простая"}
                        </Badge>
                      </div>
                      <h3>{mission.title}</h3>
                      <p>{mission.description.split("\n")[0]}</p>
                      <div className="mission-reward">
                        <Sparkles size={18} />
                        <strong>
                          {mission.base}–{mission.base + mission.bonus3}
                        </strong>
                        <span>баллов</span>
                        <small>с бонусом за просмотры</small>
                      </div>
                      <div className="card-actions">
                        <button
                          className="secondary"
                          onClick={() => setModal({ type: "details", mission })}
                        >
                          Подробнее
                        </button>
                        <button
                          onClick={() => {
                            if (requireUser())
                              setModal({ type: "submit", mission });
                          }}
                        >
                          <Plus size={17} />
                          Отправить ролик
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
              <div className="how-strip">
                <IconBox tone="orange">
                  <Gift size={24} />
                </IconBox>
                <div>
                  <h3>Хороший контент заслуживает подарков</h3>
                  <p>
                    Обменивай баллы на сертификаты, а со статусом
                    топ-амбассадора — на технику.
                  </p>
                </div>
                <button
                  className="text-button"
                  onClick={() => navigate("market")}
                >
                  В маркет <ChevronRight size={18} />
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
                    ? `Привет, ${user.name.split(" ")[0]}!`
                    : "Твой личный кабинет"
                }
                text="Всё, что ты создаёшь, имеет значение."
              />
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
                      <span>Доступно для обмена</span>
                      <h2>
                        {format(user.points)} <small>баллов</small>
                      </h2>
                      <button onClick={() => navigate("market")}>
                        Выбрать подарок <ShoppingBag size={18} />
                      </button>
                      <Sparkles className="balance-spark" />
                    </section>
                    <section className="panel">
                      <h3>
                        Твои видео <Film size={19} />
                      </h3>
                      <div className="video-counts">
                        {[
                          ["approved", "Принято"],
                          ["rejected", "Отклонено"],
                          ["pending", "На проверке"],
                        ].map(([s, l]) => (
                          <div key={s}>
                            <strong>
                              {
                                personal.submissions.filter(
                                  (v: Row) => v.status === s,
                                ).length
                              }
                            </strong>
                            <span>{l}</span>
                          </div>
                        ))}
                      </div>
                    </section>
                  </div>
                  <section className="panel">
                    <div className="panel-heading">
                      <h3>Мои ролики</h3>
                      <button
                        className="text-button"
                        onClick={() => navigate("missions")}
                      >
                        <Plus size={17} />
                        Новый ролик
                      </button>
                    </div>
                    {personal.submissions.length ? (
                      <div className="record-list">
                        {personal.submissions.map((s: Row) => (
                          <div className="record" key={s.id}>
                            <IconBox>
                              <Film size={20} />
                            </IconBox>
                            <div className="record-content">
                              <b>{s.mission_title}</b>
                              <a href={s.url} target="_blank" rel="noreferrer">
                                Открыть ролик <ExternalLink size={12} />
                              </a>
                              {s.reason && <small>{s.reason}</small>}
                              {s.status === "approved" && (
                                <small>
                                  {s.views === null
                                    ? `Просмотры: после ${date(s.due_at)} МСК`
                                    : `${format(s.views)} просмотров · бонус ${s.views_bonus} баллов`}
                                </small>
                              )}
                            </div>
                            <div className="record-end">
                              <Badge
                                tone={
                                  s.status === "approved"
                                    ? "green"
                                    : s.status === "rejected"
                                      ? "red"
                                      : "soft"
                                }
                              >
                                {status[s.status]}
                              </Badge>
                              {s.status === "approved" && (
                                <strong>
                                  +{s.base + (s.views_bonus || 0)}
                                </strong>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <Empty title="Здесь появятся твои ролики">
                        Выбери миссию и отправь первую ссылку на проверку.
                      </Empty>
                    )}
                  </section>
                  <section className="panel">
                    <h3>Мои подарки</h3>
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
                          <Badge>{status[o.status] || "Обмен оформлен"}</Badge>
                        </div>
                      ))
                    ) : (
                      <Empty icon={Gift} title="Первый подарок ещё впереди">
                        Копи баллы за ролики и заглядывай в маркет.
                      </Empty>
                    )}
                  </section>
                  <section className="panel">
                    <h3>История баллов</h3>
                    {personal.ledger.length ? (
                      personal.ledger.map((l: Row) => (
                        <div className="record compact" key={l.id}>
                          <div className="record-content">
                            <b>{l.label}</b>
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
                        Начисления появятся после проверки первого ролика.
                      </p>
                    )}
                  </section>
                </>
              )}
            </>
          )}
          {tab === "market" && (
            <>
              <PageTitle
                eyebrow="ТВОЙ КОНТЕНТ ПРИНОСИТ БОЛЬШЕ"
                title="Маркет подарков"
                text="Маленькие радости и большие цели — выбирай своё."
              />
              <div className="market-balance">
                <Sparkles size={22} />
                <span>Твой баланс</span>
                <strong>{user ? format(user.points) : "—"}</strong>
                <span>баллов</span>
                {!user && (
                  <button className="text-button" onClick={openTelegram}>
                    Войти через Telegram
                  </button>
                )}
              </div>
              <div className="section-heading">
                <div>
                  <h2>Подарочные сертификаты</h2>
                  <p>От трёх принятых роликов — и подарок твой.</p>
                </div>
              </div>
              <div className="product-grid">
                {products
                  .filter((p) => p.category === "certificate")
                  .map((p) => (
                    <Product
                      key={p.id}
                      product={p}
                      user={user}
                      redeem={() => {
                        if (requireUser())
                          setModal({ type: "redeem", product: p });
                      }}
                    />
                  ))}
              </div>
              <div className="section-heading">
                <div>
                  <h2>
                    <Crown size={27} />
                    Больше возможностей
                  </h2>
                  <p>Техника доступна со статусом топ-амбассадора.</p>
                </div>
                <button className="text-button" onClick={() => navigate("top")}>
                  Как получить статус <ChevronRight size={17} />
                </button>
              </div>
              <div className="product-grid">
                {products
                  .filter((p) => p.category === "tech")
                  .map((p) => (
                    <Product
                      key={p.id}
                      product={p}
                      user={user}
                      redeem={() => {
                        if (requireUser())
                          setModal({ type: "redeem", product: p });
                      }}
                    />
                  ))}
              </div>
              <div className="notice">
                <Clock3 size={20} />
                <span>
                  Техника достаётся первому, кто оформит обмен при выполнении
                  всех условий. Статус не гарантирует наличие приза.
                </span>
              </div>
            </>
          )}
          {tab === "top" && (
            <>
              <PageTitle
                eyebrow="СОЗДАВАЙ БОЛЬШЕ. ПОЛУЧАЙ БОЛЬШЕ."
                title="Топ-Амбассадор"
                text="Твой следующий уровень в клубе Фоксфорда."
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
                    : "Твой контент может больше"}
                </h2>
                <p>
                  Снимай, вдохновляй, открывай технику в маркете.
                  <br />
                  Прогресс за всё время, без ежемесячного старта с нуля.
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
          {tab === "wheel" && (
            <>
              <PageTitle
                eyebrow="ПРИГЛАШАЙ. СОЗДАВАЙ. ПРОБУЙ."
                title="Колесо фоксиков"
                text="Ещё один повод делиться тем, что тебе нравится."
              />
              <div className="wheel-layout">
                <section className="panel wheel-panel">
                  <Badge tone="purple">До 300 баллов за вращение</Badge>
                  <div className="wheel-wrap">
                    <div className="wheel-pointer" />
                    <div
                      className="wheel"
                      style={{
                        transform: `rotate(${rotation}deg)`,
                        background: `conic-gradient(${config.wheel_prizes.map((_: Row, i: number) => `${["#ede3ff", "#ffca9f", "#d6f5df", "#ffe8a2", "#c5c4ff", "#ffd1e0"][i % 6]} ${(i * 100) / config.wheel_prizes.length}% ${((i + 1) * 100) / config.wheel_prizes.length}%`).join(",")})`,
                      }}
                    >
                      {config.wheel_prizes.map((p: Row, i: number) => (
                        <span
                          key={i}
                          className="wheel-label"
                          style={{
                            transform: `rotate(${((i + 0.5) * 360) / config.wheel_prizes.length}deg) translateY(-108px)`,
                          }}
                        >
                          <b>{p.points}</b>
                          <small>баллов</small>
                        </span>
                      ))}
                      <div className="wheel-center">
                        <Fox />
                      </div>
                    </div>
                  </div>
                  {win !== null && (
                    <div className="win" role="status">
                      {win > 0
                        ? `Твои +${win} баллов!`
                        : "В этот раз — без баллов. Следующая попытка впереди!"}
                    </div>
                  )}
                  <button
                    className="wide"
                    disabled={spinning || !config.wheel_enabled}
                    onClick={spin}
                  >
                    {spinning ? (
                      <>
                        <LoaderCircle className="spinner" size={18} />
                        Колесо вращается
                      </>
                    ) : config.wheel_enabled ? (
                      user?.free_spins ? (
                        "Использовать бесплатное вращение"
                      ) : (
                        `Вращать за ${config.spin_cost} бонусов`
                      )
                    ) : (
                      "Скоро запустим колесо"
                    )}
                  </button>
                  <p className="small muted">
                    {config.wheel_enabled
                      ? "Результат выбирается сервером по опубликованным вероятностям."
                      : "Условия и вероятности будут опубликованы до запуска."}
                  </p>
                </section>
                <div>
                  <section className="panel">
                    <h3>Твои возможности</h3>
                    <div className="record compact">
                      <span>Бонусы для колеса</span>
                      <strong>{format(user?.bonuses)}</strong>
                    </div>
                    <div className="record compact">
                      <span>Бесплатные вращения</span>
                      <strong>{format(user?.free_spins)}</strong>
                    </div>
                    <p className="small muted">
                      Бонусы для колеса учитываются отдельно от баллов для
                      подарков.
                    </p>
                  </section>
                  <section className="panel">
                    <IconBox tone="orange">
                      <Users />
                    </IconBox>
                    <h3>Вместе интереснее</h3>
                    <p>
                      {config.referral_enabled
                        ? `Пригласи друга. После его первого принятого ролика получишь ${config.referral_bonus} бонусов.`
                        : "Реферальная программа готовится к запуску. Поделись клубом с друзьями."}
                    </p>
                    <button
                      className="secondary wide"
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
                    {config.free_spins_per_video > 0 && (
                      <p className="small">
                        За каждый принятый ролик — {config.free_spins_per_video}{" "}
                        бесплатных вращений.
                      </p>
                    )}
                  </section>
                  {config.wheel_enabled && (
                    <section className="panel">
                      <h3>Честные вероятности</h3>
                      {config.wheel_prizes.map((p: Row, i: number) => (
                        <div className="record compact" key={i}>
                          <span>{p.points} баллов</span>
                          <b>{p.weight / 100}%</b>
                        </div>
                      ))}
                    </section>
                  )}
                </div>
              </div>
            </>
          )}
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
            <span>
              Всё получается, когда интересно <Sparkles size={13} />
            </span>
          </footer>
        </main>
      </div>
      <nav className="mobile-nav">
        {tabs.map((t) => (
          <button
            key={t.id}
            className={tab === t.id ? "active" : ""}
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
        <Modal
          title={
            modal.type === "details"
              ? modal.mission.title
              : modal.type === "submit"
                ? "Отправить ролик"
                : modal.type === "redeem"
                  ? "Забираем подарок?"
                  : modal.type === "rules"
                    ? "Как всё устроено"
                    : modal.type === "share"
                      ? "Твоё приглашение"
                      : "Твой клуб — в Telegram"
          }
          close={() => setModal(null)}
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
              <RichText text={modal.mission.description} />
              <RewardTable mission={modal.mission} />
              <button
                className="wide"
                onClick={() => {
                  if (requireUser())
                    setModal({ type: "submit", mission: modal.mission });
                }}
              >
                <Plus size={18} />
                Отправить ролик
              </button>
            </>
          )}
          {modal.type === "submit" && (
            <Submit
              mission={modal.mission}
              busy={busy}
              submit={(data) =>
                action(
                  () => api("/submissions", data),
                  "Ролик отправлен на проверку",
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
                  зарезервирован за тобой.
                </p>
              </div>
              <button
                className="wide"
                disabled={busy}
                onClick={() =>
                  action(
                    () => api("/redeem", { product_id: modal.product.id }),
                    "Подарок зарезервирован!",
                  )
                }
              >
                {busy ? "Оформляем…" : "Подтвердить обмен"}
              </button>
            </>
          )}
          {modal.type === "rules" && (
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
                    "До трёх видео в неделю на все миссии вместе.",
                  ],
                  [
                    "Забирай баллы",
                    "За принятие — 50 или 100 баллов по сложности; через 14 дней — один бонус за просмотры.",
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
}: {
  eyebrow: string;
  title: string;
  text: string;
}) {
  return (
    <div className="page-title">
      <div className="eyebrow muted">{eyebrow}</div>
      <h1>{title}</h1>
      <p>{text}</p>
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
        <h3>Продолжим в Telegram?</h3>
        <p>Там тебя ждут личный баланс, отправка роликов и подарки.</p>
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
  redeem,
}: {
  product: Row;
  user?: Row;
  redeem: () => void;
}) {
  const eligible =
    user &&
    user.points >= p.price &&
    user.accepted >= p.min_videos &&
    (!p.requires_top || user.top_at);
  return (
    <article className="product-card">
      <div
        className={
          "product-art " +
          (p.category === "tech"
            ? "tech"
            : p.id === "ozon"
              ? "ozon"
              : "other-product")
        }
      >
        {p.category === "tech" ? (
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
              {p.id === "ozon" ? "ozon" : "ПОДАРОК"}
            </span>
            <span className="gift-denomination">
              500 <small>₽</small>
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
        {p.min_videos > 0 && (
          <p className="small">Нужно минимум {p.min_videos} принятых ролика.</p>
        )}
        <button
          className="wide"
          disabled={p.stock <= 0 || (!!user && !eligible)}
          onClick={redeem}
        >
          {p.stock <= 0 ? (
            "Скоро снова в маркете"
          ) : p.requires_top && !user?.top_at ? (
            <>
              <LockKeyhole size={16} />
              Нужен топ-статус
            </>
          ) : user && !eligible ? (
            "Пока не выполнены условия"
          ) : (
            "Обменять баллы"
          )}
        </button>
      </div>
    </article>
  );
}
function RewardTable({ mission: m }: { mission: Row }) {
  return (
    <div className="reward-table">
      <h3>Сколько баллов получишь</h3>
      {[
        ["За принятый ролик", m.base],
        ["500–1 999 просмотров", "+" + m.bonus1],
        ["2 000–4 999 просмотров", "+" + m.bonus2],
        ["5 000+ просмотров", "+" + m.bonus3],
      ].map(([label, value]) => (
        <div key={label}>
          <span>{label}</span>
          <b>{value}</b>
        </div>
      ))}
      <small>
        Один бонус за просмотры в первые 14 дней. До 500 просмотров бонуса нет.
      </small>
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
      <Badge>{mission.title}</Badge>
      <Field
        label="Ссылка на опубликованный ролик"
        hint="Полная ссылка TikTok: tiktok.com/@автор/video/номер"
      >
        <input
          type="url"
          required
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://www.tiktok.com/@…/video/…"
        />
      </Field>
      <Field
        label="Дата и время публикации"
        hint="Укажите время в часовом поясе вашего устройства. От него отсчитываются 14 дней."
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
      <button className="wide" disabled={busy || !confirmed}>
        {busy ? "Отправляем…" : "Отправить на проверку"}
      </button>
    </form>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
