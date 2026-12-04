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
// Position and velocity join continuously; the final velocity is exactly zero.
export function spinProgress(t: number, slope: number) {
  const x = Math.max(0, Math.min(1, t));
  const m = Math.max(0, Math.min(2, slope));
  return (m - 2) * x ** 3 + (3 - 2 * m) * x ** 2 + m * x;
}
export function createWheelMotion(
  paint: (angle: number) => void,
  reduced: () => boolean,
  clock: Clock = {
    now: () => performance.now(),
    request: (callback) => requestAnimationFrame(callback),
    cancel: (id) => cancelAnimationFrame(id),
  },
): WheelMotion {
  let angle = 0, frame = 0, started = 0, last = 0, speed = 0;
  let active = false, gentle = false;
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
    speed = (gentle ? 35 : 540) * Math.min(1, (now - started) / 650);
    angle += speed * Math.min(50, now - last) / 1000;
    last = now;
    paint(angle);
    frame = clock.request(waiting);
  };
  return {
    start() {
      stop();
      active = true;
      gentle = reduced();
      started = last = clock.now();
      speed = 0;
      frame = clock.request(waiting);
    },
    finish(index, count) {
      if (!active) return Promise.resolve();
      const target = rotationForWinner(angle, index, count, gentle ? 0 : 5);
      clock.cancel(frame);
      const from = angle, distance = target - from;
      const duration = gentle ? 700 : 4800;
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
