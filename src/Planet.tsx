import type { CSSProperties } from "react";
import { type Body, ringed } from "./stars";
import { type Activity, currentTheme, useStore } from "./store";
import { accentOf, corona } from "./theme";

const ORBIT = "M1.2 12A10.8 3.2 0 0 0 22.8 12A10.8 3.2 0 0 0 1.2 12";

/** Half of the ring, so that one passes behind the disc and the other in front of it. */
const Half = ({ front }: { front?: boolean }) => (
  <svg x="0" y={front ? 12 : 0} width="24" height="12" viewBox={front ? "0 12 24 12" : "0 0 24 12"}>
    <path className="ring" d={ORBIT} />
    <path className="run" d={ORBIT} pathLength={100} />
  </svg>
);

/** The body of a project, small and in its color. The ring says what its conversations are doing. */
export function Planet({ of, body, is }: { of: number; body: Body; is?: Activity }) {
  const r = body === "hole" ? 4.6 : ringed(body) ? 5.4 : 6.6;
  return (
    <svg className="planet" viewBox="0 0 24 24" aria-hidden data-body={body} data-is={is || undefined} style={{ "--c": accentOf(corona(of), currentTheme(useStore())) } as CSSProperties}>
      <g transform="rotate(-17 12 12)">
        <Half />
        {body === "hole" && <circle className="halo" cx="12" cy="12" r="6.6" />}
        <circle className="disc" cx="12" cy="12" r={r} />
        {body === "jupiter" && <path className="cloud" d="M5.9 9.7H18.1M5.6 12.6H18.4M7 15.4H17" />}
        {body === "moon" && <path className="crescent" d="M12 5.4A6.6 6.6 0 0 0 12 18.6A8.6 8.6 0 0 1 12 5.4Z" />}
        <Half front />
      </g>
    </svg>
  );
}
