import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const git = (...args) => execFileSync("git", args, {
  cwd: root, encoding: "utf8", maxBuffer: 8 * 1024 * 1024,
}).trim();

try {
  if (git("status", "--porcelain", "--untracked-files=normal"))
    throw new Error("Сначала сохраните изменения коммитом: архив собирается из HEAD, а не из рабочей папки.");
  execFileSync(process.execPath, [fileURLToPath(new URL("serverless-reference.mjs", import.meta.url)), "--check"], { cwd: root, stdio: "inherit" });
  const revision = git("rev-parse", "HEAD");
  const files = git("ls-tree", "-r", "-z", "--name-only", "HEAD").split("\0").filter(Boolean);
  if (files.some(p => (/\.(?:db|sqlite|sqlite3)$/.test(p)
    || /(^|\/)(?:\.env(?:\..*)?|\.dev\.vars(?:\..*)?|\.bot\.local\.json|\.tgcloud|\.wrangler|\.qa|node_modules|dist|backups|handoff)(?:\/|$)/.test(p))
    && ![".env.example", ".dev.vars.example"].includes(p)))
    throw new Error("Среди файлов коммита найдены служебные или секретные пути. Проверьте git ls-files.");
  const output = new URL("../handoff/", import.meta.url);
  mkdirSync(output, { recursive: true });
  const zip = new URL("foxford-ambassadors-transfer.zip", output);
  git("-c", "core.autocrlf=false", "-c", "core.eol=lf", "archive", "--format=zip", "--prefix=foxford-ambassadors/", `--output=${fileURLToPath(zip)}`, "HEAD");
  const bytes = readFileSync(zip);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const manifest = {
    format: 1,
    repository: "https://github.com/rabudllin-ux/foxford-ambassadors",
    revision,
    tree: git("rev-parse", "HEAD^{tree}"),
    version: JSON.parse(git("show", "HEAD:package.json")).version,
    archive: "foxford-ambassadors-transfer.zip",
    prefix: "foxford-ambassadors/",
    bytes: bytes.length,
    sha256,
    files,
    entrypoint: "START_HERE.md",
    targets: { cloudflare: "implemented_current_test_bot", telegram_serverless: "reference_kit_adapter_not_implemented" },
    test_bot_guide: "docs/TEST_BOT_DEVELOPMENT.md",
    serverless_kit: "migration/telegram-serverless/README.md",
    transfer_guide: "docs/TRANSFER_PACKAGE.md",
    telegram_migration: "docs/TELEGRAM_SERVERLESS.md",
  };
  writeFileSync(new URL("TRANSFER_MANIFEST.json", output), JSON.stringify(manifest, null, 2) + "\n");
  writeFileSync(new URL("SHA256SUMS.txt", output), `${sha256}  foxford-ambassadors-transfer.zip\n`);
  console.log(`Пакет: ${fileURLToPath(zip)}\nКоммит: ${revision}\nФайлов: ${files.length}\nSHA-256: ${sha256}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : "Не удалось собрать пакет передачи.");
  process.exitCode = 1;
}
