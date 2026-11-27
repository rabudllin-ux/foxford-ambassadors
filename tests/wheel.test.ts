import test from "node:test";
import assert from "node:assert/strict";
import {
  rotationForWinner,
  sectorPath,
  wheelPoint,
} from "../src/client/wheel-geometry.ts";
test("pointer lands in every winning sector for 2–12 prizes over repeated rotations", () => {
  for (let count = 2; count <= 12; count++) {
    let previous = 0;
    for (let repeat = 0; repeat < 3; repeat++)
      for (let index = 0; index < count; index++) {
        const next = rotationForWinner(previous, index, count);
        const pointerAngle = ((-next % 360) + 360) % 360;
        assert.equal(Math.floor(pointerAngle / (360 / count)), index);
        assert.ok(next - previous >= 1800);
        previous = next;
      }
  }
});
test("SVG labels remain inside the wheel and clear of its central cap", () => {
  for (let count = 2; count <= 12; count++)
    for (let i = 0; i < count; i++) {
      const point = wheelPoint(
        ((i + 0.5) * 360) / count,
        count > 8 ? 131 : 117,
      );
      assert.ok(
        point.x >= 35 && point.x <= 325 && point.y >= 35 && point.y <= 325,
      );
      assert.ok(Math.hypot(point.x - 180, point.y - 180) > 100);
      assert.ok(!sectorPath(i, count).includes("NaN"));
    }
});
