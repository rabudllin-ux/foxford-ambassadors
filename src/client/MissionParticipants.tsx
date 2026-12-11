import React, { useEffect, useRef, useState } from "react";
import { api, date } from "./api";
import { exportCsv } from "./csv";
import { StatusBadge } from "./StatusBadge";

type Participant = {
  id: string; user_id: string; name: string; username: string; status: string;
  created_at: string; awarded: number; reach_count: number | null;
};

export function MissionParticipants({ id, track }: { id: string; track: string }) {
  const [offset,setOffset] = useState(0);
  const [data,setData] = useState<{mission:{title:string};submissions:Participant[];has_more:boolean} | null>(null);
  const [error,setError] = useState("");
  const [exporting,setExporting] = useState(false);
  const lock = useRef(false);
  const path = "/admin/mission-participants?id=" + encodeURIComponent(id);
  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError("");
    api(path+"&offset="+offset,undefined,undefined,controller.signal,track)
      .then(result => { if (!controller.signal.aborted) setData(result); })
      .catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [path,track,offset]);

  async function download() {
    if (lock.current) return;
    lock.current = true;
    setExporting(true);
    setError("");
    try {
      await exportCsv<Participant>({
        path, track, fileName:"foxford-mission-" + id.replace(/[^\w-]/g,"_") + ".csv",
        headers:["Миссия","ID решения","Telegram ID","Имя","Имя пользователя","Статус","Отправлено (МСК)","Добавлено баллов","Охваты"],
        rows: page => page.submissions,
        cells: r => [data?.mission.title,r.id,r.user_id,r.name,r.username,({approved:"Принято",pending:"На проверке",rejected:"Нужно уточнить"} as Record<string,string>)[r.status],date(r.created_at),r.awarded,r.reach_count],
      });
    } catch (e) { setError((e as Error).message); }
    finally { lock.current = false; setExporting(false); }
  }

  return <div>
    {error && <p role="alert">{error}</p>}
    {!data && !error && <p>Загружаем участников…</p>}
    {data && <>
      <h3>{data.mission.title}</h3>
      <p className="small muted">В списке и CSV — все отправки, включая повторные после уточнения.</p>
      <button type="button" className="secondary" disabled={exporting} onClick={download}>
        {exporting ? "Готовим файл…" : "Скачать CSV участников"}
      </button>
      {!data.submissions.length && <p>Пока никто не участвовал.</p>}
      {data.submissions.map(r => <div className="record" key={r.id}>
        <div className="record-content"><b>{r.name}</b>
          <small>{r.username ? "@"+r.username+" · " : ""}Telegram ID {r.user_id}</small>
          <small>{date(r.created_at)} МСК</small>
        </div>
        <StatusBadge status={r.status} />
      </div>)}
      {(!!offset || data.has_more) && <div className="access-pagination">
        <button type="button" disabled={!offset} onClick={() => setOffset(offset-50)}>Назад</button>
        <span>Страница {offset/50+1}</span>
        <button type="button" disabled={!data.has_more} onClick={() => setOffset(offset+50)}>Далее</button>
      </div>}
    </>}
  </div>;
}
