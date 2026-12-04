export function wheelPoint(angle: number, radius: number) {
  const radians = ((angle - 90) * Math.PI) / 180;
  return {
    x: 180 + radius * Math.cos(radians),
    y: 180 + radius * Math.sin(radians),
  };
}
export function sectorPath(index: number, count: number) {
  const start = wheelPoint((index * 360) / count, 170);
  const end = wheelPoint(((index + 1) * 360) / count, 170);
  return `M 180 180 L ${start.x} ${start.y} A 170 170 0 0 1 ${end.x} ${end.y} Z`;
}
export function rotationForWinner(
  previous: number,
  index: number,
  count: number,
  turns = 5,
) {
  if (
    !Number.isInteger(count) ||
    count < 2 ||
    count > 12 ||
    !Number.isInteger(index) ||
    index < 0 ||
    index >= count
  )
    throw new Error("Некорректный сектор колеса.");
  const normalize = (angle: number) => ((angle % 360) + 360) % 360;
  const target = normalize(-((index + 0.5) * 360) / count);
  return previous + turns * 360 + normalize(target - normalize(previous));
}
