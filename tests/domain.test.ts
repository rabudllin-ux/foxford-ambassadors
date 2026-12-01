import test from "node:test";
import assert from "node:assert/strict";
import {
  viewBonus,
  weekKey,
  videoIdentity,
  validatePrizes,
  selectPrize,
  supportChatUrl,
} from "../src/server/domain.ts";
import { verifyTelegram } from "../src/server/auth.ts";
import { createHmac } from "node:crypto";

test("support chat accepts Telegram usernames and invites only", () => {
  assert.equal(supportChatUrl("  "), "");
  assert.equal(supportChatUrl(" @Club_Help "), "https://t.me/Club_Help");
  assert.equal(supportChatUrl("t.me/+AbC-123"), "https://t.me/+AbC-123");
  assert.equal(supportChatUrl("https://t.me/joinchat/AbC_123/"), "https://t.me/joinchat/AbC_123");
  for (const link of ["javascript:alert(1)", "https://t.me@bad.test/help", "https://t.me.example/help", "https://t.me/share/url?url=abc"]) {
    assert.throws(() => supportChatUrl(link));
  }
});

test("exact view bonus boundaries for simple and complex missions", () => {
  const boundaries = [499, 500, 1999, 2000, 4999, 5000];
  assert.deepEqual(
    boundaries.map((n) => viewBonus(n, [50, 75, 100])),
    [0, 50, 50, 75, 75, 100],
  );
  assert.deepEqual(
    boundaries.map((n) => viewBonus(n, [100, 150, 200])),
    [0, 100, 100, 150, 150, 200],
  );
});
test("week changes on Monday at midnight Moscow, including year boundary", () => {
  assert.equal(weekKey(new Date("2026-11-29T20:59:59Z")), "2026-11-23");
  assert.equal(weekKey(new Date("2026-11-29T21:00:00Z")), "2026-11-30");
  assert.equal(weekKey(new Date("2027-01-01T00:00:00Z")), "2026-12-28");
});
test("normalizes aliases to one video ID and rejects unsafe or short URLs", () => {
  assert.equal(
    videoIdentity("https://www.tiktok.com/@one/video/123456789?share=1").key,
    videoIdentity("https://m.tiktok.com/@two/video/123456789/").key,
  );
  assert.equal(videoIdentity("https://www.tiktok.com/@one/video/00123").key, "tiktok:123");
  for (const url of [
    "http://tiktok.com/@x/video/1",
    "https://evil.tiktok.com/@x/video/1",
    "https://localhost/private",
    "https://vm.tiktok.com/xyz",
    "https://tiktok.com@evil.com/@x/video/1",
  ])
    assert.throws(() => videoIdentity(url));
});
test("prize weights must total 100% and a 300 point prize has real nonzero samples", () => {
  const prizes = validatePrizes([
    { points: 0, weight: 9999 },
    { points: 300, weight: 1 },
  ]);
  assert.equal(selectPrize(prizes, 9998).points, 0);
  assert.equal(selectPrize(prizes, 9999).points, 300);
  assert.throws(() =>
    validatePrizes([
      { points: 0, weight: 10000 },
      { points: 300, weight: 0 },
    ]),
  );
  assert.throws(() =>
    validatePrizes([
      { points: 0, weight: 5000 },
      { points: 301, weight: 5000 },
    ]),
  );
  assert.throws(() => selectPrize(prizes, 10000));
});
function signed(params: URLSearchParams, token = "TEST_ONLY_TOKEN") {
  const value = [...params]
    .sort(([a], [b]) => a.localeCompare(b, "en"))
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
  const key = createHmac("sha256", "WebAppData").update(token).digest();
  params.set("hash", createHmac("sha256", key).update(value).digest("hex"));
  return params.toString();
}
test("Telegram signature, age and duplicate fields are verified server-side", async () => {
  const now = Date.now();
  const params = new URLSearchParams({
    auth_date: String(Math.floor(now / 1000)),
    user: JSON.stringify({ id: 7514879614, first_name: "Test" }),
    start_param: "ref_123",
  });
  const raw = signed(params);
  assert.equal(
    (await verifyTelegram(raw, "TEST_ONLY_TOKEN", now)).id,
    "7514879614",
  );
  await assert.rejects(verifyTelegram(raw, "WRONG_TOKEN", now));
  await assert.rejects(verifyTelegram(raw, "TEST_ONLY_TOKEN", now + 86401000));
  await assert.rejects(
    verifyTelegram(raw + "&auth_date=123", "TEST_ONLY_TOKEN", now),
  );
  await assert.rejects(
    verifyTelegram(raw.replace("Test", "Hacked"), "TEST_ONLY_TOKEN", now),
  );
});
