import { rotationForWinner } from "./wheel-geometry";

export type WheelMotion = {
  start: () => void;
  finish: (index: number, count: number) => Promise<void>;
  stop: () => void;
};
type Clock = {
  now: () => number;
  request: (callback: (time: number) => void) => number;
  cancel: (id: number) => void;
};
export const SPIN_DURATION_MS = 6400;

// Brief acceleration, then a long deceleration tail for the last few sectors.
// Integrating velocity keeps both position and speed continuous at the join.
export function spinProgress(t: number, slope: number) {
  const x = Math.max(0, Math.min(1, t));
  if (x === 1) return 1;
  const m = Math.max(0, Math.min(2, slope));
  const ramp = .16;
  const peak = (1 - ramp * m / 2) / (ramp / 2 + (1 - ramp) / 4);
  if (x < ramp) return m * x + (peak - m) * x * x / (2 * ramp);
  const u = (x - ramp) / (1 - ramp);
  return ramp * (m + peak) / 2 + peak * (1 - ramp) / 4 * (1 - (1 - u) ** 4);
}
export function createWheelMotion(
  paint: (angle: number) => void,
  clock: Clock = {
    now: () => performance.now(),
    request: (callback) => requestAnimationFrame(callback),
    cancel: (id) => cancelAnimationFrame(id),
  },
): WheelMotion {
  let angle = 0, frame = 0, started = 0, last = 0, speed = 0;
  let active = false;
  let resolve: (() => void) | undefined;
  const stop = () => {
    active = false;
    clock.cancel(frame);
    resolve?.();
    resolve = undefined;
  };
  const waiting = (now: number) => {
    if (!active) return;
    // Cap background-tab deltas so returning to Telegram never causes a jump.
    speed = 540 * Math.min(1, (now - started) / 650);
    angle += speed * Math.min(50, now - last) / 1000;
    last = now;
    paint(angle);
    frame = clock.request(waiting);
  };
  return {
    start() {
      stop();
      active = true;
      started = last = clock.now();
      speed = 0;
      frame = clock.request(waiting);
    },
    finish(index, count) {
      if (!active) return Promise.resolve();
      // This explicit user action always makes full turns. Reduced motion only
      // disables decorative effects in Wheel/CSS; it must not reveal the prize early.
      const target = rotationForWinner(angle, index, count, 6);
      clock.cancel(frame);
      const from = angle, distance = target - from;
      const duration = SPIN_DURATION_MS;
      const slope = distance > 0 ? speed * duration / 1000 / distance : 0;
      const beginning = clock.now();
      return new Promise<void>((done) => {
        resolve = done;
        const settle = (now: number) => {
          if (!active) return;
          const progress = (now - beginning) / duration;
          angle = from + distance * spinProgress(progress, slope);
          paint(angle);
          if (progress >= 1) stop();
          else frame = clock.request(settle);
        };
        frame = clock.request(settle);
      });
    },
    stop,
  };
}
