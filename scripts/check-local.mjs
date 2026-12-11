// Integration smoke test. Only accepts loopback; never run against real participants.
import { createHmac, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const base = "http://127.0.0.1:8787";
const memberId = Date.now();
function auth(id) {
  const params = new URLSearchParams({
    auth_date: String(Math.floor(Date.now() / 1000)),
    user: JSON.stringify({ id, first_name: "Local QA" }),
  });
  const value = [...params]
    .sort(([a], [b]) => a.localeCompare(b, "en"))
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
  const key = createHmac("sha256", "WebAppData")
    .update("TEST_ONLY_TOKEN")
    .digest();
  params.set("hash", createHmac("sha256", key).update(value).digest("hex"));
  return "tma " + params.toString();
}
async function call(path, data, id = 7514879614, key = randomUUID()) {
  const r = await fetch(base + "/api" + path, {
    method: data === undefined ? "GET" : "POST",
    headers: {
      Authorization: auth(id),
      "Content-Type": "application/json",
      "Idempotency-Key": key,
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  return { status: r.status, data: await r.json() };
}
const anon = await fetch(base + "/api/admin/overview");
assert.equal(anon.status, 401);
assert.equal((await call("/admin/overview", undefined, memberId)).status, 403);
const overview = await call("/admin/overview");
assert.equal((await call("/track", {track:"student"},memberId)).status,200);
assert.equal(overview.status, 200);
assert.equal(overview.data.all_missions.length >= 5, true);
const stamp = Date.now().toString();
const key = randomUUID();
const submitted = await call(
  "/submissions",
  {
    mission_id: "trend",
    url: `https://www.tiktok.com/@qa/video/${stamp}`,
    published_at: new Date().toISOString(),
    confirmed: true,
  },
  memberId,
  key,
);
assert.equal(submitted.status, 201, JSON.stringify(submitted.data));
const approvalKey = randomUUID();
const approved = await call(
  "/admin/review",
  { id: key, action: "approve" },
  7514879614,
  approvalKey,
);
assert.equal(approved.status, 200, JSON.stringify(approved.data));
assert.equal(
  (
    await call(
      "/admin/review",
      { id: key, action: "approve" },
      7514879614,
      approvalKey,
    )
  ).status,
  200,
);
assert.equal(
  (await call("/admin/review", { id: key, action: "approve" })).status,
  409,
);
const member = await call("/me", undefined, memberId);
assert.equal((await call("/redeem", { product_id: "ozon" }, memberId)).status, 400);
assert.equal((await call("/redeem", { product_id: "ozon", expected_price: 1 }, memberId)).status, 409);
const acceptedVideo = member.data.submissions.find((s) => s.id === key);
assert.equal(acceptedVideo.status, "approved");
assert.equal(acceptedVideo.base_paid, 0);
assert.equal(Date.parse(acceptedVideo.payout_due_at) - Date.parse(acceptedVideo.created_at), 14 * 86400_000);
assert.equal((await call("/admin/views", {
  id: key, views: 1000, sampled_at: new Date().toISOString(), evidence: "Локальная проверка",
})).status, 409);
const missionKey = randomUUID();
const missionRequest = {
  title: "Local QA mission",
  description: "Local integration test only",
  difficulty: "simple",
  base: 50,
  bonus1: 50,
  bonus2: 75,
  bonus3: 100,
  active: false,
  position: 50,
};
const newMission = await call("/admin/missions", missionRequest, undefined, missionKey);
assert.equal(newMission.status, 200, JSON.stringify(newMission.data));
assert.deepEqual((await call("/admin/missions", missionRequest, undefined, missionKey)).data,newMission.data);
const savedMission = (await call("/admin/overview")).data.all_missions.find(m => m.id === newMission.data.id);
assert.equal(savedMission.version,1);
assert.equal((await call("/admin/missions",{...savedMission,version:0})).status,409);
const audit = (await call("/admin/audit?category=missions")).data.operations.filter(op => op.id === missionKey);
assert.equal(audit.length,1,"D1 should record exactly one committed mission change");
assert.equal(audit[0].subject,missionRequest.title);
const settings = overview.data.settings;
assert.equal(
  (
    await call("/admin/settings", {
      ...settings,
      wheel_prizes: [
        { points: 0, weight: 9999 },
        { points: 300, weight: 1 },
      ],
    })
  ).status,
  200,
);
assert.equal(
  (
    await call("/admin/settings", {
      ...settings,
      wheel_prizes: [
        { points: 0, weight: 10000 },
        { points: 300, weight: 0 },
      ],
    })
  ).status,
  400,
);
assert.equal(
  (
    await call("/admin/resets", {
      due_at: new Date(Date.now() + 3600000).toISOString(),
      restock: {},
    })
  ).status,
  400,
);
console.log(
  "Local API checks passed: authentication, permissions, submission, idempotent approval, immutable rewards, mission replay and audit, wheel validation, five-day warning.",
);
