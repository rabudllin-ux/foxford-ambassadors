import React, { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { wheelPoint, sectorPath } from "./wheel-geometry";
import { createWheelMotion, type WheelMotion } from "./wheel-motion";
import { tg } from "./api";
import "./wheel.css";

export type WheelPrize = { points: number; weight: number };
// The same purple, lime, orange and warm white as the Foxford interface.
const colors = ["#f0e9ff", "#4c0ec9", "#c5f238", "#ff6e2f", "#7038e0", "#e4f6b3"];

export const Wheel = forwardRef<WheelMotion, {
  prizes: WheelPrize[];
  spinning: boolean;
  winner: number | null;
}>(function Wheel({ prizes, spinning, winner }, ref) {
  const rotor = useRef<HTMLDivElement>(null);
  const pointer = useRef<HTMLDivElement>(null);
  const captions = useRef<(SVGGElement | null)[]>([]);
  const count = useRef(prizes.length);
  count.current = prizes.length;
  const lastSector = useRef(0);
  const lastTick = useRef(0);
  const motion = useRef<WheelMotion | null>(null);
  if (!motion.current) motion.current = createWheelMotion((angle) => {
    // Animate an HTML rotor: SVG CSS transforms differ between mobile WebViews.
    if (rotor.current) rotor.current.style.transform = `rotate(${angle}deg)`;
    captions.current.forEach((caption) => caption?.setAttribute("transform", `rotate(${-angle})`));
    const sector = angle / (360 / count.current);
    const changed = Math.floor(sector) !== lastSector.current;
    const gentle = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (pointer.current && !gentle)
      pointer.current.style.transform = `rotate(${-16 * Math.max(0, 1 - (sector % 1) * 5)}deg)`;
    if (changed && !gentle && performance.now() - lastTick.current > 85) {
      lastTick.current = performance.now();
      try { tg()?.HapticFeedback?.impactOccurred("light"); } catch { /* Optional on older Telegram clients. */ }
    }
    lastSector.current = Math.floor(sector);
  }, () => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  useImperativeHandle(ref, () => motion.current!, []);
  useEffect(() => () => motion.current?.stop(), []);
  useEffect(() => {
    if (!spinning && pointer.current) pointer.current.style.transform = "rotate(0deg)";
  }, [spinning]);
  const celebrated = winner !== null && prizes[winner]?.points > 0;

  return (
    <div className={`wheel-wrap${spinning ? " is-spinning" : ""}${celebrated ? " has-won" : ""}`} aria-label="Колесо призов" aria-busy={spinning}>
      <div className="wheel-halo" aria-hidden="true" />
      <div className="wheel-rim" aria-hidden="true">
        {Array.from({ length: 32 }, (_, i) => <i key={i} style={{ "--peg-angle": `${i * 11.25}deg` } as React.CSSProperties} />)}
      </div>
      <div className="wheel-rotor" ref={rotor}>
        <svg className="wheel-disk" viewBox="0 0 360 360" role="img" aria-label={`Возможные призы: ${prizes.map(p => p.points + " баллов").join(", ")}`}>
          <circle cx="180" cy="180" r="174" fill="#fff" />
          {prizes.map((prize, index) => {
            const label = wheelPoint(((index + 0.5) * 360) / prizes.length, prizes.length > 8 ? 131 : 117);
            const color = colors[index % colors.length];
            const dark = color === "#4c0ec9" || color === "#7038e0";
            return <g key={index}>
              <path className={winner === index ? "wheel-sector selected" : "wheel-sector"} d={sectorPath(index, prizes.length)} fill={color} stroke="#fff" strokeWidth="2" />
              <g transform={`translate(${label.x} ${label.y})`}>
                <g ref={el => { captions.current[index] = el; }} fill={dark ? "#fff" : "#2c2620"}>
                  <text textAnchor="middle" y="1" className="wheel-number" fontSize={prizes.length > 8 ? 22 : 29}>{prize.points}</text>
                  <text textAnchor="middle" y="18" className="wheel-unit" fontSize="12">баллов</text>
                </g>
              </g>
            </g>;
          })}
          <circle cx="180" cy="180" r="169" fill="none" stroke="#2c1646" strokeOpacity=".12" strokeWidth="4" />
        </svg>
      </div>
      <div className="wheel-pointer" ref={pointer} aria-hidden="true"><span /></div>
      <div className="wheel-center" aria-hidden="true"><img src="/favicon.svg" alt="" /><span>ФОКСФОРД</span></div>
      {celebrated && <div className="wheel-confetti" aria-hidden="true">{Array.from({ length: 12 }, (_, i) => <i key={i} style={{ "--burst-angle": `${i * 30}deg`, "--burst-color": colors[(i + 1) % colors.length] } as React.CSSProperties} />)}</div>}
    </div>
  );
});
