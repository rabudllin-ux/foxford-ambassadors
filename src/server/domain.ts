export function supportChatUrl(raw: string): string {
  const value = raw.trim();
  if (!value) return "";
  const username = value.match(/^@([a-zA-Z][a-zA-Z0-9_]{0,31})$/);
  if (username) return `https://t.me/${username[1]}`;
  const link = value.match(/^(?:https:\/\/)?t\.me\/([a-zA-Z][a-zA-Z0-9_]{0,31}|\+[a-zA-Z0-9_-]+|joinchat\/[a-zA-Z0-9_-]+)\/?$/i);
  if (!link) throw new Error("Укажите @имя чата или ссылку-приглашение t.me.");
  return `https://t.me/${link[1]}`;
}

export function weekKey(date: Date): string {
  const moscow = new Date(date.getTime() + 3 * 3600_000);
  const day = (moscow.getUTCDay() + 6) % 7;
  moscow.setUTCDate(moscow.getUTCDate() - day);
  return moscow.toISOString().slice(0, 10);
}
export function viewBonus(views: number, bonuses: number[]): number {
  return views >= 5000
    ? bonuses[2]
    : views >= 2000
      ? bonuses[1]
      : views >= 500
        ? bonuses[0]
        : 0;
}
export function videoIdentity(input: string): { key: string; url: string } {
  let url: URL;
  try { url = new URL(input); }
  catch { throw new Error("Нужна полная HTTPS-ссылка на ролик TikTok."); }
  if (url.protocol !== "https:" || url.username || url.password || url.port)
    throw new Error("Нужна HTTPS-ссылка на опубликованный ролик TikTok.");
  if (!["www.tiktok.com", "tiktok.com", "m.tiktok.com"].includes(url.hostname))
    throw new Error(
      "Вставьте полную ссылку TikTok вида tiktok.com/@автор/video/номер. Короткую ссылку сначала откройте в браузере.",
    );
  const match = url.pathname.match(/^\/@([\w.]+)\/video\/(\d+)\/?$/);
  const number = match?.[2].replace(/^0+/, "");
  if (!match || !number) throw new Error("Нужна полная ссылка на отдельный ролик TikTok.");
  return {
    key: "tiktok:" + number,
    url: `https://www.tiktok.com/@${match[1]}/video/${number}`,
  };
}
export function validatePrizes(
  value: unknown,
): { points: number; weight: number }[] {
  if (!Array.isArray(value) || value.length < 2 || value.length > 12)
    throw new Error("Укажите от 2 до 12 призов.");
  let sum = 0;
  const result = value.map((p) => {
    if (
      !p ||
      !Number.isInteger(p.points) ||
      p.points < 0 ||
      p.points > 300 ||
      !Number.isInteger(p.weight) ||
      p.weight <= 0
    )
      throw new Error(
        "Призы: от 0 до 300 баллов; вероятность должна быть больше нуля.",
      );
    sum += p.weight;
    return { points: p.points as number, weight: p.weight as number };
  });
  if (sum !== 10000)
    throw new Error("Сумма вероятностей должна быть ровно 100%.");
  if (new Set(result.map((p) => p.points)).size !== result.length)
    throw new Error("Объедините одинаковые призы.");
  return result;
}
export function selectPrize(
  prizes: { points: number; weight: number }[],
  sample: number,
) {
  if (!Number.isInteger(sample) || sample < 0 || sample >= 10000)
    throw new Error("Invalid random sample");
  let total = 0;
  for (let i = 0; i < prizes.length; i++) {
    total += prizes[i].weight;
    if (sample < total) return { ...prizes[i], index: i };
  }
  throw new Error("Invalid prize distribution");
}
export function randomSample(): number {
  const buffer = new Uint32Array(1);
  // Rejection sampling avoids modulo bias.
  const limit = Math.floor(0x100000000 / 10000) * 10000;
  do {
    crypto.getRandomValues(buffer);
  } while (buffer[0] >= limit);
  return buffer[0] % 10000;
}
