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

export const publicationPlatforms = ["tiktok", "youtube", "vk", "telegram", "instagram", "rutube", "dzen", "other"] as const;
export function publicationIdentity(input: string): { key: string; url: string; platform: string } {
  let url: URL;
  try { url = new URL(input.trim()); }
  catch { throw new Error("Нужна полная HTTPS-ссылка на публикацию."); }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || url.username || url.password || url.port ||
    !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(host) || /\.(?:localhost|local|internal|test|invalid)$/.test(host))
    throw new Error("Нужна публичная HTTPS-ссылка на публикацию.");
  if (host === "tiktok.com" || host.endsWith(".tiktok.com"))
    return { ...videoIdentity(input), platform: "tiktok" };
  const path = url.pathname;
  if (["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be", "www.youtu.be"].includes(host)) {
    const id = host.endsWith("youtu.be") ? path.slice(1).replace(/\/$/, "") :
      path === "/watch" ? url.searchParams.get("v") : path.match(/^\/(?:shorts|live|embed)\/([\w-]+)\/?$/)?.[1];
    if (!id || !/^[\w-]{11}$/.test(id)) throw new Error("Нужна ссылка на отдельное видео YouTube или Shorts.");
    return { platform: "youtube", key: "youtube:" + id, url: "https://www.youtube.com/watch?v=" + id };
  }
  if (["vk.com", "www.vk.com", "m.vk.com", "vk.ru", "www.vk.ru", "m.vk.ru", "vkvideo.ru", "www.vkvideo.ru"].includes(host)) {
    const match = (url.searchParams.get("z") || path).match(/(?:^|\/)(video|clip|wall)(-?\d+_\d+)(?:\b|\/)/);
    if (!match) throw new Error("Нужна прямая ссылка на видео, клип или публикацию ВКонтакте.");
    return { platform: "vk", key: `vk:${match[1] === "wall" ? "wall" : "video"}${match[2]}`, url: `https://vk.com/${match[1]}${match[2]}` };
  }
  if (["t.me", "telegram.me", "www.telegram.me"].includes(host)) {
    const match = path.match(/^\/(?:s\/)?([a-zA-Z][\w]{3,31})\/(\d+)\/?$/);
    if (!match || !Number(match[2])) throw new Error("Нужна ссылка на отдельную публикацию открытого Telegram-канала.");
    const channel = match[1].toLowerCase(), id = match[2].replace(/^0+/, "");
    return { platform: "telegram", key: `telegram:${channel}:${id}`, url: `https://t.me/${channel}/${id}` };
  }
  if (["instagram.com", "www.instagram.com", "m.instagram.com"].includes(host)) {
    const match = path.match(/^\/(?:p|reel|reels|tv)\/([\w-]+)\/?$/);
    if (!match) throw new Error("Нужна ссылка на отдельный пост или Reels.");
    return { platform: "instagram", key: "instagram:" + match[1], url: `https://www.instagram.com/p/${match[1]}/` };
  }
  if (["rutube.ru", "www.rutube.ru", "m.rutube.ru"].includes(host)) {
    const match = path.match(/^\/(?:video|shorts)\/([a-f0-9]{32})\/?$/i);
    if (!match) throw new Error("Нужна прямая ссылка на видео Rutube.");
    return { platform: "rutube", key: "rutube:" + match[1].toLowerCase(), url: `https://rutube.ru/video/${match[1].toLowerCase()}/` };
  }
  if (["dzen.ru", "www.dzen.ru"].includes(host)) {
    const match = path.match(/^\/(?:video\/watch|shorts|a)\/([\w-]+)\/?$/);
    if (!match) throw new Error("Нужна прямая ссылка на публикацию Дзена.");
    return { platform: "dzen", key: "dzen:" + match[1], url: `https://dzen.ru${path.replace(/\/$/, "")}` };
  }
  url.hash = "";
  for (const key of [...url.searchParams.keys()])
    if (/^utm_/i.test(key) || ["fbclid", "gclid", "share"].includes(key)) url.searchParams.delete(key);
  url.searchParams.sort();
  return { platform: "other", key: "url:" + url.href, url: url.href };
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
