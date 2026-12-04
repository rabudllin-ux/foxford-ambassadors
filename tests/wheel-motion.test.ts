import test from "node:test";
import assert from "node:assert/strict";
import { createWheelMotion, spinProgress, SPIN_DURATION_MS } from "../src/client/wheel-motion.ts";
import { requestKey } from "../src/client/api.ts";

function fixture() {
  let now = 0, id = 0;
  const queue = new Map<number, (time: number) => void>();
  const angles: number[] = [];
  const motion = createWheelMotion(angle => angles.push(angle), {
    now: () => now,
    request: callback => { queue.set(++id, callback); return id; },
    cancel: key => { queue.delete(key); },
  });
  function advance(ms: number) {
    const until = now + ms;
    while (now < until) {
      now += Math.min(16, until - now);
      const callbacks = [...queue.values()];
      queue.clear();
      callbacks.forEach(callback => callback(now));
    }
  }
  return { motion, angles, advance, queue };
}

test("wheel starts before the API response, stops on the server winner and supports repeated spins", async () => {
  const f = fixture();
  for (let repeat = 0; repeat < 2; repeat++) {
    for (let count = 2; count <= 12; count++) {
      f.motion.start();
      const previous = f.angles.at(-1) || 0;
      f.advance(400);
      assert.ok(f.angles.at(-1)! > previous);
      let completed = false;
      const landed = f.motion.finish(count - 1, count).then(() => { completed = true; });
      f.advance(200);
      await Promise.resolve();
      assert.equal(completed, false);
      f.advance(SPIN_DURATION_MS - 201);
      await Promise.resolve();
      assert.equal(completed, false, "the prize remains hidden until the entire spin finishes");
      f.advance(1);
      await landed;
      const angle = f.angles.at(-1)!;
      assert.equal(Math.floor((((-angle % 360) + 360) % 360) / (360 / count)), count - 1);
      assert.equal(f.queue.size, 0);
      assert.ok(angle - previous > 2160, "every spin completes at least six turns");
    }
    assert.ok(f.angles.every((angle, i) => i === 0 || angle >= f.angles[i - 1] - 1e-8));
  }
});

test("the final sectors slow down progressively instead of an abrupt stop", () => {
  for (const slope of [0, .5, 1, 2]) {
    let previousStep = Infinity;
    for (let i = 3; i <= 20; i++) {
      const step = spinProgress(i / 20, slope) - spinProgress((i - 1) / 20, slope);
      if (i > 4) assert.ok(step < previousStep);
      previousStep = step;
    }
    assert.ok(1 - spinProgress(.85, slope) < .002);
  }
});

test("cancel after failure or unmount releases animation promises and allows retry", async () => {
  const f = fixture();
  f.motion.start();
  f.advance(100);
  f.motion.stop();
  assert.equal(f.queue.size, 0);
  f.motion.start();
  const pending = f.motion.finish(0, 5);
  f.advance(100);
  f.motion.stop();
  await pending;
  assert.equal(f.queue.size, 0);
  await f.motion.finish(1, 5); // An already unmounted wheel never blocks the request.
});

test("deceleration is monotonic, ends exactly at the prize and has zero final velocity", () => {
  for (const slope of [0, .5, 1, 2]) {
    let previous = 0;
    for (let i = 0; i <= 100; i++) {
      const value = spinProgress(i / 100, slope);
      assert.ok(value >= previous - 1e-8 && value <= 1 + 1e-8);
      previous = value;
    }
    assert.equal(spinProgress(0, slope), 0);
    assert.equal(spinProgress(1, slope), 1);
    assert.ok((1 - spinProgress(.99999, slope)) / .00001 < .0001);
  }
});

test("request IDs work in WebViews without crypto.randomUUID", () => {
  const old = Object.getOwnPropertyDescriptor(crypto, "randomUUID");
  Object.defineProperty(crypto, "randomUUID", { value: undefined, configurable: true });
  try {
    const ids = new Set(Array.from({ length: 100 }, () => requestKey()));
    assert.equal(ids.size, 100);
    ids.forEach(id => assert.match(id, /^[a-f0-9]{32}$/));
  } finally {
    if (old) Object.defineProperty(crypto, "randomUUID", old);
    else Reflect.deleteProperty(crypto, "randomUUID");
  }
});
