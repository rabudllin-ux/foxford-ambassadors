import React, { useEffect, useRef, useState } from "react";
import { auditActions, auditCategories } from "../server/program";
import { api, date, format } from "./api";
import { exportCsv } from "./csv";

type Row = Record<string, any>;
const trackName = (user: Row) => !user.track_chosen ? "Профиль не выбран" : user.track === "parent" ? "Родитель" : "Ученик";

export function Participants({ track, revision, edit }: {
  track: string;
  revision: Row;
  edit: (type: string, row: Row) => void;
}) {
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [cursors, setCursors] = useState([""]);
  const [scope, setScope] = useState("all");
  const [page, setPage] = useState<Row | null>(null);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const exportLock = useRef(false);
  const after = cursors[cursors.length - 1];
  useEffect(() => {
    const controller = new AbortController();
    setPage(null);
    setError("");
    api("/admin/participants?" + new URLSearchParams({ q:search, after, scope:track, include_unselected:"1" }), undefined, undefined, controller.signal, track)
      .then(result => { if (!controller.signal.aborted) setPage(result); })
      .catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [track, search, after, revision]);

  async function download() {
    if (exportLock.current) return;
    exportLock.current = true;
    setExporting(true);
    setError("");
    try {
      await exportCsv<Row>({
        path: "/admin/participants?scope=" + scope, track,
        fileName: "foxford-participants-" + scope + ".csv",
        headers: ["Telegram ID", "Имя", "Имя пользователя", "Профиль", "Дата регистрации (МСК)", "Баланс", "Принято заданий"],
        rows: page => page.users,
        cells: user => [user.id, user.name, user.username, trackName(user), date(user.created_at), user.points, user.accepted],
      });
    } catch (e) { setError((e as Error).message); }
    finally { exportLock.current = false; setExporting(false); }
  }

  return <section className="panel">
    <h3>Участники</h3>
    <form className="admin-toolbar" onSubmit={e => { e.preventDefault(); setCursors([""]); setSearch(query.trim()); }}>
      <label className="field"><span>Поиск по имени</span><input value={query} onChange={e => setQuery(e.target.value)} maxLength={100} /></label>
      <button>Найти</button>
      {search && <button className="secondary" type="button" onClick={() => { setQuery(""); setSearch(""); setCursors([""]); }}>Сбросить</button>}
    </form>
    <div className="admin-toolbar">
      <label className="field"><span>Кого выгрузить</span><select value={scope} onChange={e => setScope(e.target.value)} disabled={exporting}>
        <option value="all">Всех участников бота</option><option value="parent">Родителей</option><option value="student">Учеников</option>
      </select></label>
      <button className="secondary" onClick={download} disabled={exporting}>{exporting ? "Готовим файл…" : "Скачать CSV"}</button>
    </div>
    {error && <p className="alert" role="alert">{error}</p>}
    {!page && !error && <p role="status">Загружаем участников…</p>}
    {page && !page.users.length && <p>Участники не найдены.</p>}
    {page?.users.map((u:Row) => <div className="record" key={u.id}>
      <div className="record-content"><b>{u.name}</b>
        <small>Telegram ID {u.id}{u.username && " · @" + u.username}</small>
        <small>{trackName(u)} · {format(u.points)} баллов · принято: {u.accepted}{track === "student" && " · просмотров: " + format(u.views)}</small>
      </div>
      <div className="record-actions">
        <button className="secondary" onClick={() => edit("track", {user_id:u.id,name:u.name,expected_track:u.track,track:u.track==="student"?"parent":"student",reason:""})}>Сменить трек</button>
        <button className="secondary" onClick={() => edit("adjust", {user_id:u.id,name:u.name,currency:"points",amount:0,reason:""})}>Баланс</button>
      </div>
    </div>)}
    {page && (page.next || cursors.length > 1) && <div className="access-pagination">
      <button className="secondary" disabled={cursors.length === 1} onClick={() => setCursors(cursors.slice(0,-1))}>Назад</button>
      <span>Страница {cursors.length}</span>
      <button className="secondary" disabled={!page.next} onClick={() => setCursors([...cursors,page.next])}>Далее</button>
    </div>}
  </section>;
}

export function AuditLog({ track, manager, revision }: { track: string; manager: boolean; revision: Row }) {
  const [category, setCategory] = useState("all");
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<Row | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setPage(null);
    setError("");
    api("/admin/audit?" + new URLSearchParams({ category, offset:String(offset) }), undefined, undefined, controller.signal, track)
      .then(result => { if (!controller.signal.aborted) setPage(result); })
      .catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [track, category, offset, revision]);

  return <section className="panel">
    <h3>Журнал действий</h3>
    <label className="field audit-filter"><span>Категория действий</span><select value={category} onChange={e => { setCategory(e.target.value); setOffset(0); }}>
      <option value="all">Все категории</option>
      {auditCategories.filter(([key]) => manager || key === "review").map(([key,label]) => <option key={key} value={key}>{label}</option>)}
    </select></label>
    {error && <p className="alert" role="alert">{error}</p>}
    {!page && !error && <p role="status">Загружаем журнал…</p>}
    {page && !page.operations.length && <p>В этой категории пока нет действий.</p>}
    {page?.operations.map((op:Row) => {
      const action = auditActions[op.kind.replace(/^parent_/,"") as keyof typeof auditActions];
      return <div className="record compact" key={op.id}>
        <div className="record-content">
          <b>{action?.[1] || "Системное действие"}</b>
          {op.subject && <span>{op.subject}</span>}
          <small>{op.actor_name || op.actor}{op.actor !== op.target && ` → ${op.target_name || op.target}`}</small>
        </div>
        <small>{date(op.created_at)} МСК</small>
      </div>;
    })}
    {page && (page.has_more || offset > 0) && <div className="access-pagination">
      <button className="secondary" disabled={!offset} onClick={() => setOffset(offset-50)}>Назад</button>
      <span>Страница {offset/50+1}</span>
      <button className="secondary" disabled={!page.has_more} onClick={() => setOffset(offset+50)}>Далее</button>
    </div>}
  </section>;
}
