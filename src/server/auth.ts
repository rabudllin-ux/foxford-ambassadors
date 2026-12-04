const encoder = new TextEncoder();
async function hmac(key: Uint8Array, value: string): Promise<Uint8Array> {
  const imported = await crypto.subtle.importKey(
    "raw",
    key as BufferSource,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(
    await crypto.subtle.sign("HMAC", imported, encoder.encode(value)),
  );
}
export async function verifyTelegram(
  raw: string,
  token: string,
  now = Date.now(),
) {
  if (!raw || raw.length > 16384)
    throw new Error("Откройте приложение из Telegram.");
  const params = new URLSearchParams(raw);
  if (new Set(params.keys()).size !== [...params.keys()].length)
    throw new Error("Некорректные данные входа.");
  const hash = params.get("hash") || "";
  const authDate = Number(params.get("auth_date"));
  if (
    !/^\d+$/.test(params.get("auth_date") || "") ||
    !Number.isFinite(authDate) ||
    now / 1000 - authDate > 86400 ||
    authDate > now / 1000 + 30
  )
    throw new Error("Вход устарел. Закройте и снова откройте приложение.");
  const check = [...params.entries()]
    .filter(([key]) => key !== "hash")
    .sort(([a], [b]) => a.localeCompare(b, "en"))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const secret = await hmac(encoder.encode("WebAppData"), token);
  const expected = await hmac(secret, check);
  if (!/^[a-f0-9]{64}$/i.test(hash))
    throw new Error("Подпись Telegram недействительна.");
  let diff = 0;
  for (let i = 0; i < 32; i++)
    diff |= expected[i] ^ parseInt(hash.slice(i * 2, i * 2 + 2), 16);
  if (diff) throw new Error("Подпись Telegram недействительна.");
  const user = JSON.parse(params.get("user") || "{}");
  if (
    !user || typeof user !== "object" || Array.isArray(user) ||
    !Number.isSafeInteger(user.id) ||
    user.id <= 0 ||
    typeof user.first_name !== "string"
  )
    throw new Error("Нет пользователя Telegram.");
  return {
    id: String(user.id),
    name: [user.first_name, user.last_name]
      .filter((v) => typeof v === "string")
      .join(" ")
      .slice(0, 120),
    username: String(user.username || "").slice(0, 64),
    inviter: params.get("start_param")?.match(/^ref_(\d+)$/)?.[1],
  };
}
