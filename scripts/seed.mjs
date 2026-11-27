import { readFileSync, writeFileSync } from "node:fs";
const spec = readFileSync(
  new URL("../docs/PROJECT_SPEC.md", import.meta.url),
  "utf8",
);
const tiktokNames = [
  "oge_bros",
  "ege_bros",
  "avramenko_ege",
  "avramenko_fox",
  "trushin_math",
  "budul_fox_oge",
  "ninamax_math",
  "kuznetsova_fox",
  "chorbu_fox",
  "rudnev_fox",
  "penkin_fox",
  "lisakuli_fox",
  "lit_kravchenko_fox",
  "simakova_fox",
  "gorbachev_fox",
  "lukantseva_fox",
  "safianov_fox",
];
const tiktok =
  "\n\nАккаунты преподавателей:\n" +
  tiktokNames.map((n) => `@${n} — https://www.tiktok.com/@${n}`).join("\n");
const telegram =
  "\n\nКаналы преподавателей:\n" +
  [...spec.matchAll(/\| (@[\w_]+) \| (https:\/\/t.me\/[^ ]+) \|/g)]
    .map((m) => `${m[1]} — ${m[2]}`)
    .join("\n");
const common =
  "\n\nПеред публикацией:\n• Добавь хештег #Фоксфорд в описание.\n• Проверь, что профиль открыт.\n• Не удаляй и не скрывай опубликованный ролик.\n\nОбщий лимит — до трёх видео в неделю. Просмотры учитываются за первые 14 дней после публикации. Начисляется один бонус по достигнутому диапазону; бонусы не складываются.";
const missions = [
  [
    "trend",
    "Тренд про учёбу в Фоксфорде",
    "Выбери любой тренд в TikTok и сними ролик про подготовку к экзаменам или учёбу в Домашней школе.\n\nПокажи связь с Фоксфордом: добавь скрин платформы, фрагмент вебинара, преподавателя или упомяни Фоксфорд в видео или вслух. Одного логотипа без связи с учёбой или преподавателями недостаточно.\n\nПримеры амбассадоров:\nhttps://disk.360.yandex.ru/i/fjhEOe6Lc-OM8w\nhttps://disk.360.yandex.ru/i/junMZ4gDwNkhhQ",
    false,
  ],
  [
    "edit",
    "Эдит с преподавателем",
    "Собери эдит или нарезку с моментами из вебинара медийного преподавателя Фоксфорда. Выбери смешные реакции, запоминающиеся фразы или моменты с занятия. Добавь трендовую музыку и эффекты на свой вкус.\n\nОтметь в TikTok преподавателя, который появился в ролике.\n\nПримеры амбассадоров:\nhttps://disk.360.yandex.ru/i/7XQYQual1r_F6g\nhttps://disk.360.yandex.ru/i/Mow79nzJb8-RQA\nhttps://disk.360.yandex.ru/i/vifv4xOBuAaCrg" +
      tiktok,
    false,
  ],
  [
    "lifehack",
    "Поделись лайфхаком для учёбы",
    "Выбери один совет, который помогает тебе в учёбе, и объясни на своём примере. Например: как планировать подготовку к экзаменам, заниматься, когда не хочется, не откладывать подготовку или найти мотивацию.\n\nУпомяни Фоксфорд и расскажи, как он связан с твоей учёбой.",
    false,
  ],
  [
    "teacher-tiktok",
    "Тема из TikTok преподавателя",
    "Расскажи о ролике из TikTok преподавателя Фоксфорда, который помог тебе разобраться в теме. Покажи фрагмент или объясни тему своими словами. Поделись, чего ты раньше не знал и как объяснение помогло.\n\nВ конце посоветуй зрителям заглянуть в TikTok преподавателя. Отметь его аккаунт." +
      tiktok,
    true,
  ],
  [
    "teacher-telegram",
    "Расскажи о Telegram преподавателя",
    "Найди в Telegram-канале преподавателя Фоксфорда материал, который помог тебе в учёбе: карточки, разбор или совет.\n\nСними ролик: поделись одной полезной мыслью и объясни, как она пригодится при подготовке. В конце посоветуй зрителям заглянуть в канал. В описании к ролику укажи название канала преподавателя." +
      telegram,
    true,
  ],
];
const quote = (s) => "'" + String(s).replaceAll("'", "''") + "'";
writeFileSync(
  new URL("../migrations/0002_missions.sql", import.meta.url),
  "-- Initial five missions. Existing submission rewards are stored as snapshots.\n" +
    missions
      .map(
        ([id, title, description, complex], i) =>
          `INSERT INTO missions(id,title,description,difficulty,base,bonus1,bonus2,bonus3,position) VALUES(${[id, title, description + common, complex ? "complex" : "simple"].map(quote).join(",")},${complex ? "100,100,150,200" : "50,50,75,100"},${i});`,
      )
      .join("\n") +
    "\n",
);
