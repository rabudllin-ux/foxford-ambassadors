export const tg = () => (window as any).Telegram?.WebApp;
export async function api(
  path: string,
  data?: unknown,
  key?: string,
): Promise<any> {
  const response = await fetch("/api" + path, {
    method: data === undefined ? "GET" : "POST",
    headers: {
      "Content-Type": "application/json",
      ...(tg()?.initData ? { Authorization: "tma " + tg().initData } : {}),
      ...(data !== undefined
        ? { "Idempotency-Key": key || crypto.randomUUID() }
        : {}),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const result = (await response.json()) as any;
  if (!response.ok)
    throw new Error(result.error || "Не удалось выполнить запрос.");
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
