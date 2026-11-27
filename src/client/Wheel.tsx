import React from "react";
import { wheelPoint, sectorPath } from "./wheel-geometry";
export type WheelPrize = { points: number; weight: number };
const colors = [
  "#ff6e2f",
  "#4c0ec9",
  "#c5f238",
  "#fbd6ea",
  "#ffd740",
  "#9b73ff",
];
export function Wheel({
  prizes,
  rotation,
  spinning,
}: {
  prizes: WheelPrize[];
  rotation: number;
  spinning: boolean;
}) {
  return (
    <div className="wheel-wrap" aria-label="Колесо призов" aria-busy={spinning}>
      <div className="wheel-pointer" aria-hidden="true" />
      <svg
        className="wheel-disk"
        viewBox="0 0 360 360"
        role="img"
        aria-label={`Возможные призы: ${prizes.map((p) => p.points + " баллов").join(", ")}`}
        style={{ transform: `rotate(${rotation}deg)` }}
      >
        <circle cx="180" cy="180" r="175" fill="#2c2620" />
        {prizes.map((prize, index) => {
          const label = wheelPoint(
            ((index + 0.5) * 360) / prizes.length,
            prizes.length > 8 ? 131 : 117,
          );
          return (
            <g key={index}>
              <path
                d={sectorPath(index, prizes.length)}
                fill={colors[index % colors.length]}
                stroke="#fff"
                strokeWidth="2"
              />
              <g transform={`translate(${label.x} ${label.y})`}>
                <g
                  className="wheel-caption"
                  style={{ transform: `rotate(${-rotation}deg)` }}
                  fill={index % colors.length < 2 ? "#fff" : "#2c2620"}
                >
                  <text
                    textAnchor="middle"
                    y="1"
                    className="wheel-number"
                    fontSize={prizes.length > 8 ? 22 : 29}
                  >
                    {prize.points}
                  </text>
                  <text
                    textAnchor="middle"
                    y="19"
                    className="wheel-unit"
                    fontSize="12"
                  >
                    баллов
                  </text>
                </g>
              </g>
            </g>
          );
        })}
      </svg>
      <div className="wheel-center" aria-hidden="true">
        <img src="/brand/foxford-logo.svg" alt="" />
      </div>
    </div>
  );
}
