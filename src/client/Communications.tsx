import React, { useRef, useState } from "react";
import { api, date, requestKey } from "./api";
type Row = Record<string,any>;
const events:Record<string,string>={referral:"Бонус за приглашение",approved:"Решение принято",rejected:"Нужно уточнить решение",points:"Баллы за ролик и просмотры",reach:"Бонус за охваты",exchange:"Обмен оформлен",delivery:"Статус подарка изменён",cancelled:"Обмен отменён",adjusted:"Баланс изменён администратором"};
export function Communications({track,data,refresh,onError}:{track:string;data:Row;refresh:()=>Promise<void>;onError:(s:string)=>void}) {
 const [templates,setTemplates]=useState<Row[]>(data.notification_templates),[text,setText]=useState(""),[audience,setAudience]=useState(track),[preview,setPreview]=useState(false),[busy,setBusy]=useState(false),[result,setResult]=useState("");
 const lock=useRef(false);
 const draftRequest = useRef<{ audience:string; text:string; key:string } | null>(null);
 const count=data.audience_counts.filter((r:Row)=>audience==="all"||r.track===audience).reduce((n:number,r:Row)=>n+r.n,0);
 const example=(body:string)=>body.replaceAll("{details}","Спасибо за участие! В копилке ещё 50 баллов.").replaceAll("{mission}","Семейная история").replaceAll("{points}","50").replaceAll("{reason}","Уточните ссылку").replaceAll("{gift}","Подарок клуба").replaceAll("{delivery}","Готовим отправку");
 async function saveTemplate(row:Row) {
   if (lock.current) return;
   lock.current = true;
   setBusy(true);
   try {
     row.requestKey ||= requestKey();
     const saved = await api("/admin/notification-template", {
       event:row.event, version:row.version, body:row.body,
     },row.requestKey,undefined,track);
     setTemplates(old => old.map(t => t.event === row.event
       ? { ...t, body:saved.body, version:saved.version+1, requestKey:undefined }
       : t));
     setResult("Текст сохранён. Новые уведомления будут приходить с ним.");
   } catch (e) { onError((e as Error).message); }
   finally { lock.current = false; setBusy(false); }
 }
 async function send() {
   const request = draftRequest.current;
   if (lock.current || !preview || !request) return;
   lock.current = true;
   setBusy(true);
   try {
     await api("/admin/broadcast",{text,audience,confirmed:true},request.key,undefined,track);
     draftRequest.current = null;
     setResult("Рассылка добавлена в очередь. Статистика доставки — ниже.");
     setPreview(false);
     setText("");
     await refresh().catch(() => setResult("Рассылка добавлена в очередь. Нажмите «Обновить доставку», чтобы увидеть статистику."));
   } catch (e) { onError((e as Error).message); }
   finally { lock.current = false; setBusy(false); }
 }
 return <section className="panel communications"><h3>Уведомления в боте</h3><p>Бот сообщает о принятии решения, уточнениях, баллах и подарках. Доставка идёт через очередь с обработкой раз в пять минут; время зависит от числа сообщений. Пользователь должен запустить бота; если он заблокирован, сообщение не доставится.</p><p className="small muted">Пустое поле оставляет стандартный текст. Доступны подстановки: {"{details}"} — полное стандартное сообщение; {"{mission}"}, {"{points}"}, {"{reason}"}, {"{gift}"}, {"{delivery}"}. Текст без HTML. Уже поставленные в очередь сообщения не меняются.</p>
 {result && <p className="notice" role="status">{result}</p>}
 {templates.filter(r=>track!=="parent"||r.event!=="points").filter(r=>track!=="student"||r.event!=="reach").map(row=><details key={row.event}><summary>{events[row.event] || row.event}</summary><label className="field"><span>Текст уведомления</span><textarea rows={4} maxLength={2000} disabled={busy} value={row.body} placeholder="Оставьте пустым для стандартного сообщения" onChange={e=>setTemplates(old=>old.map(r=>r.event===row.event?{...r,body:e.target.value,requestKey:undefined}:r))} /></label><p className="message-preview">{example(row.body || "{details}")}</p><div className="communication-actions"><small>Это пример. В боте появятся данные конкретного события.</small><button type="button" disabled={busy} onClick={()=>saveTemplate(row)}>Сохранить текст</button></div></details>)}
 <h3>Рассылка участникам</h3><label className="field"><span>Кому отправить</span><select disabled={busy} value={audience} onChange={e=>{setAudience(e.target.value);setPreview(false);}}><option value="student">Ученикам</option><option value="parent">Родителям</option><option value="all">Всем участникам</option></select></label><p>Получателей: {count}. Учитываются зарегистрированные участники; доставка зависит от доступности бота.</p><label className="field"><span>Сообщение</span><textarea rows={6} maxLength={3500} disabled={busy} value={text} onChange={e=>{setText(e.target.value);setPreview(false);}} /></label><button type="button" disabled={busy||!text.trim()||!count} onClick={()=>{if(draftRequest.current?.text!==text || draftRequest.current?.audience!==audience) draftRequest.current={text,audience,key:requestKey()};setPreview(true);}}>Предпросмотр рассылки</button>
 {preview && <div className="broadcast-confirm"><h4>Проверьте перед отправкой</h4><p>Аудитория: {audience==="all"?"все участники":audience==="parent"?"родители":"ученики"} · {count} получателей на момент просмотра.</p><p className="message-preview">{text}</p><p>После подтверждения сообщение попадёт в очередь бота. Отменить доставленное сообщение нельзя.</p><div className="communication-actions"><button type="button" disabled={busy} onClick={send}>{busy ? "Добавляем в очередь…" : "Подтвердить рассылку"}</button><button type="button" className="secondary" disabled={busy} onClick={()=>setPreview(false)}>Вернуться к тексту</button></div></div>}
 <h3>Последние рассылки</h3><button type="button" className="secondary" disabled={busy} onClick={()=>refresh().catch(e=>onError(e.message))}>Обновить доставку</button>{data.broadcasts.map((b:Row)=><div className="record" key={b.id}><div className="record-content"><b>{date(b.created_at)} МСК</b><p>{JSON.parse(b.data).text}</p><small>Всего: {b.total} · отправлено: {b.sent || 0} · не доставлено: {b.failed || 0} · в очереди: {b.total-(b.sent||0)-(b.failed||0)}</small></div></div>)}
 </section>;
}
