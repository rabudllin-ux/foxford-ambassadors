import { readFileSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readConfig } from "./read-config.mjs";
const root = new URL("../", import.meta.url);
try {
  const input = JSON.parse(
    readFileSync(new URL(".bot.local.json", root), "utf8").replace(
      /^\uFEFF/,
      "",
    ),
  );
  if (!/^\d+:[\w-]{20,}$/.test(input.token || ""))
    throw new Error(
      "Вставьте токен бота в поле token файла .bot.local.json. Файл исключён из Git.",
    );
  if (!/^\d+$/.test(input.owner_telegram_id || ""))
    throw new Error("Укажите числовой ID владельца.");
  const url = new URL(input.app_url);
  if (url.protocol !== "https:" || url.username || url.password)
    throw new Error("Укажите публичный HTTPS-адрес Mini App в app_url.");
  const configURL = new URL("wrangler.jsonc", root);
  const config = readConfig(configURL);
  let info;
  try {
    info = await (
      await fetch(`https://api.telegram.org/bot${input.token}/getMe`)
    ).json();
  } catch {
    throw new Error("Не удалось связаться с Telegram для проверки токена.");
  }
  if (!info.ok)
    throw new Error("Telegram не принял токен. Проверьте его в BotFather.");
  if (
    info.result.username.toLowerCase() !==
    String(input.username).replace(/^@/, "").toLowerCase()
  )
    throw new Error(
      "Токен относится к другому боту. Исправьте username в .bot.local.json.",
    );
  config.vars.BOT_USERNAME = info.result.username;
  config.vars.OWNER_TELEGRAM_ID = input.owner_telegram_id;
  writeFileSync(configURL, JSON.stringify(config, null, 2) + "\n");
  const code = await new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        fileURLToPath(new URL("node_modules/wrangler/bin/wrangler.js", root)),
        "secret",
        "bulk",
      ],
      { cwd: fileURLToPath(root), stdio: ["pipe", "inherit", "inherit"] },
    );
    child.on("error", reject);
    child.on("exit", resolve);
    child.stdin.end(JSON.stringify({ BOT_TOKEN: input.token }));
  });
  if (code !== 0)
    throw new Error("Cloudflare не подтвердил сохранение секрета.");
  if (input.app_url) {
    const url = new URL(input.app_url);
    if (url.protocol !== "https:")
      throw new Error("Для Mini App нужен HTTPS-адрес.");
    let menu;
    try {
      menu = await (
        await fetch(
          `https://api.telegram.org/bot${input.token}/setChatMenuButton`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              menu_button: {
                type: "web_app",
                text: "Открыть клуб",
                web_app: { url: url.href },
              },
            }),
          },
        )
      ).json();
    } catch {
      throw new Error(
        "Секрет сохранён, но не удалось подключить кнопку меню Telegram.",
      );
    }
    if (!menu.ok)
      throw new Error("Секрет сохранён, но Telegram не принял кнопку меню.");
    console.log("Кнопка «Открыть клуб» подключена.");
  }
  // Remove the token from the local handoff file after successful setup.
  input.token = "";
  writeFileSync(
    new URL(".bot.local.json", root),
    JSON.stringify(input, null, 2) + "\n",
  );
  console.log(
    `Токен @${info.result.username} сохранён в Cloudflare Secrets и удалён из локального файла. Выполните npm run deploy для применения переменных бота.`,
  );
} catch (error) {
  console.error(error.message || "Настройка не завершена.");
  process.exitCode = 1;
}
