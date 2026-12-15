import { appPath } from "./path";
export const tg = () => (window as any).Telegram?.WebApp;
export function requestKey() {
  // Some Telegram WebViews support getRandomValues but not randomUUID.
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join("");
}
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export async function api(
  path: string,
  data?: unknown,
  key?: string,
  signal?: AbortSignal,
  adminTrack?: string,
  includeAuth = true,
): Promise<any> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, 20000);
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  try {
  const response = await fetch(appPath("/api" + path), {
    signal: controller.signal,
    method: data === undefined ? "GET" : "POST",
    headers: {
      "Content-Type": "application/json",
      ...(adminTrack ? { "X-Admin-Track": adminTrack } : {}),
      ...(includeAuth && tg()?.initData ? { Authorization: "tma " + tg().initData } : {}),
      ...(data !== undefined
        ? { "Idempotency-Key": key || requestKey() }
        : {}),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  let result: any;
  try { result = await response.json(); }
  catch { throw new ApiError("Не удалось получить ответ. Пожалуйста, попробуйте ещё раз.", response.ok ? 502 : response.status); }
  if (!response.ok)
    throw new ApiError(
      result.error || "Не получилось сохранить изменения. Пожалуйста, попробуйте ещё раз.",
      response.status,
    );
  return result;
  } catch (error) {
    if (controller.signal.aborted) throw new ApiError("Ответ немного задержался. Пожалуйста, попробуйте ещё раз.", 408);
    if (error instanceof TypeError) throw new ApiError("Связь прервалась. Проверьте подключение и повторите.", 503);
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}
export const format = (n: number | string | null | undefined) =>
  Number(n || 0).toLocaleString("ru-RU");
export const date = (value: string) =>
  new Date(value).toLocaleString("ru-RU", {
    timeZone: "Europe/Moscow",
    dateStyle: "short",
    timeStyle: "short",
  });
