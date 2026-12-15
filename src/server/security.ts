export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export async function boundedBytes(request: Request, max: number): Promise<Uint8Array> {
  if (Number(request.headers.get("Content-Length")) > max) throw new HttpError(413,"Файл слишком большой. Максимум 1 МБ.");
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError(400,"Добавьте файл.");
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const {done,value} = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > max) { await reader.cancel(); throw new HttpError(413,"Файл слишком большой. Максимум 1 МБ."); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk,offset); offset += chunk.length; }
  return bytes;
}

export async function readJsonBody(request: Request): Promise<Record<string, any>> {
  const maxBytes = 32768;
  if (Number(request.headers.get("Content-Length")) > maxBytes)
    throw new HttpError(413, "Запрос слишком большой.");
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError(400, "Некорректный JSON.");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0, raw = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new HttpError(413, "Запрос слишком большой.");
      }
      raw += decoder.decode(value, { stream: true });
    }
    raw += decoder.decode();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      throw new HttpError(400, "Некорректный JSON.");
    return parsed;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "Некорректный JSON.");
  } finally { reader.releaseLock(); }
}

export function secureResponse(response: Response) {
  const headers = new Headers(response.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  headers.set("Content-Security-Policy", "default-src 'self'; script-src 'self' https://telegram.org; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self'; connect-src 'self'; frame-ancestors 'self' https://web.telegram.org https://*.telegram.org; base-uri 'self'; form-action 'self'; object-src 'none'");
  if (headers.get("Content-Type")?.includes("text/html")) headers.set("Cache-Control", "no-store");
  return new Response(response.body, { status: response.status, headers });
}
