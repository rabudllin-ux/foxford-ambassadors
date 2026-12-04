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
): Promise<any> {
  const response = await fetch("/api" + path, {
    signal,
    method: data === undefined ? "GET" : "POST",
    headers: {
      "Content-Type": "application/json",
      ...(tg()?.initData ? { Authorization: "tma " + tg().initData } : {}),
      ...(data !== undefined
        ? { "Idempotency-Key": key || requestKey() }
        : {}),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const result = (await response.json()) as any;
  if (!response.ok)
    throw new ApiError(
      result.error || "Не удалось выполнить запрос.",
      response.status,
    );
  return result;
}
export const format = (n: number | string | null | undefined) =>
  Number(n || 0).toLocaleString("ru-RU");
export const date = (value: string) =>
  new Date(value).toLocaleString("ru-RU", {
    timeZone: "Europe/Moscow",
    dateStyle: "short",
    timeStyle: "short",
  });
