import React, { useEffect, useRef, useState } from "react";
import { api, date, requestKey } from "./api";

type Row = Record<string, any>;
const labels: Record<string,string> = {member:"Без доступа",moderator:"Модератор",admin:"Администратор"};
const role = (user: Row) => user.role === "member" ? "member" : user.role === "admin" && user.can_manage ? "admin" : "moderator";

export function AccessManager({ onError, onSuccess }: {onError:(message:string)=>void;onSuccess:(message:string)=>void}) {
  const [query,setQuery] = useState(""), [filter,setFilter] = useState(""), [offset,setOffset] = useState(0);
  const [data,setData] = useState<Row | null>(null), [loading,setLoading] = useState(false), [busy,setBusy] = useState(false);
  const [selected,setSelected] = useState<Row | null>(null), [access,setAccess] = useState("moderator"), [reason,setReason] = useState(""), [error,setError] = useState("");
  const requestId = useRef(""), lock = useRef(false), version = useRef(0);
  async function load() {
    const current = ++version.current;
    setLoading(true);
    setError("");
    try {
      const result = await api("/admin/access?q="+encodeURIComponent(filter)+"&offset="+offset);
      if (current === version.current) setData(result);
    } catch (e) {
      if (current !== version.current) return;
      const message = (e as Error).message;
      setError(message);
      onError(message);
    } finally {
      if (current === version.current) setLoading(false);
    }
  }
  useEffect(() => {
    setData(null);
    void load();
    return () => { version.current++; };
  },[filter,offset]);
  function search(next: string) {
    setSelected(null);
    if (next === filter && offset === 0) void load();
    else {
      setOffset(0);
      setFilter(next);
    }
  }
  async function save() {
    if (!selected || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await api("/admin/access",{user_id:selected.id,access,expected_version:selected.access_version,reason},requestId.current);
      setSelected(null);
      onSuccess(access === "member" ? "Доступ к админке отозван" : "Доступ к админке сохранён");
      await load();
    } catch (e) { setError((e as Error).message); }
    finally { lock.current = false; setBusy(false); }
  }
  return <section className="panel access-manager">
    <h3>Доступы к админке</h3>
    <p>Права действуют в обоих треках. Назначать и отзывать их может только владелец.</p>
    <div className="access-roles">
      <p><b>Модератор</b> — проверяет работы и просмотры. Не видит кошельки и данные выдачи подарков, не управляет экономикой и доступами.</p>
      <p><b>Администратор</b> — управляет миссиями, подарками, балансами, треками, правилами и периодами. Видит данные выдачи. Не может назначать доступы.</p>
      <p><b>Без доступа</b> — обычный участник. Его задания, баллы и покупки сохраняются.</p>
    </div>
    <form className="access-search" onSubmit={e=>{e.preventDefault();if(!busy && !loading) search(query.trim());}}>
      <label className="field"><span>Найти участника по Telegram ID или @username</span><input value={query} maxLength={100} onChange={e=>setQuery(e.target.value)} placeholder="123456789 или @username" /></label>
      <button disabled={busy || loading}>Найти</button>
      <button type="button" className="secondary" disabled={busy || loading} onClick={()=>{setQuery("");search("");}}>Обновить список</button>
    </form>
    <p className="small muted">Если человека нет в списке, попросите его сначала открыть Mini App через бота. @username может меняться — перед назначением проверьте числовой Telegram ID.</p>
    {error && <div className="alert" role="alert">{error}</div>}
    {loading && <p role="status">Загружаем доступы…</p>}
    {data && !data.users.length && !loading && <p>Участники не найдены.</p>}
    {data?.users.map((user:Row)=><div className="record" key={user.id}>
      <div className="record-content"><b>{user.name}</b><small>Telegram ID: {user.id} · {user.username ? "@"+user.username : "без username"}</small><small>{user.track === "parent" ? "Родитель" : "Ученик"} · {user.owner ? "Владелец" : labels[role(user)]}</small></div>
      <button className="secondary" disabled={busy || loading || user.owner} onClick={()=>{setSelected(user);setAccess(role(user)==="member"?"moderator":role(user));setReason("");setError("");requestId.current=requestKey();}}>{user.owner ? "Доступ защищён" : "Изменить доступ"}</button>
    </div>)}
    <div className="access-pagination"><button className="secondary" disabled={busy || loading || offset===0} onClick={()=>{setOffset(Math.max(0,offset-40));setSelected(null);}}>Назад</button><span>Страница {offset/40+1}</span><button className="secondary" disabled={busy || loading || !data?.has_more} onClick={()=>{setOffset(offset+40);setSelected(null);}}>Далее</button></div>
    {selected && <form className="access-editor" onSubmit={e=>{e.preventDefault();save();}}>
      <h3>Изменить доступ: {selected.name}</h3><p><b>Telegram ID: {selected.id}</b> · сейчас {labels[role(selected)]}</p>
      <label className="field"><span>Уровень доступа</span><select autoFocus disabled={busy} value={access} onChange={e=>{setAccess(e.target.value);requestId.current=requestKey();}}>{Object.entries(labels).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
      <label className="field"><span>Причина изменения</span><textarea required disabled={busy} minLength={3} maxLength={1000} rows={3} value={reason} onChange={e=>setReason(e.target.value)} placeholder="Например: проверка работ родительского трека" /></label>
      {access === "admin" && <p className="notice">Этот человек сможет менять балансы, цены, призы и правила обоих треков, а также читать информацию о выдаче подарков.</p>}
      {access === "member" && <p className="notice">Доступ закроется при следующем запросе к серверу. Участие в программе сохранится.</p>}
      <button disabled={busy || loading || reason.trim().length<3}>{busy ? "Сохраняем…" : access === "member" ? "Подтвердить отзыв доступа" : "Подтвердить назначение"}</button> <button type="button" className="secondary" disabled={busy} onClick={()=>setSelected(null)}>Отмена</button>
    </form>}
    {!!data?.audit.length && <><h3>Последние изменения доступа</h3>{data.audit.map((entry:Row)=>{const change=JSON.parse(entry.data);return <div className="record compact" key={entry.id}><div className="record-content"><b>Telegram ID {entry.target}: {labels[change.previous]} → {labels[change.access]}</b><small>{date(entry.created_at)} МСК · {change.reason}</small></div></div>;})}</>}
  </section>;
}
