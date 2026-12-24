import type { PointerEvent } from "react";
import { PreviewPanel } from "./PreviewPanel";
import { ReviewPanel } from "./ReviewPanel";
import { actions, type Project, useStore } from "./store";

/** What sits next to the conversation: the changes or the site. */
export function Side({ project }: { project: Project }) {
  const { side, sideWidth } = useStore();
  if (!side) return null;
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const { right, width } = e.currentTarget.closest(".work")!.getBoundingClientRect();
    actions.resizeSide((right - e.clientX) / width);
  };
  return (
    <div className="side" style={{ width: `${sideWidth * 100}%` }}>
      <div
        className="divider"
        data-dir="row"
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={move}
        onDoubleClick={() => actions.resizeSide(0.46)}
      />
      {side === "review" ? <ReviewPanel key={project.id} project={project} /> : <PreviewPanel key={project.id} project={project} />}
    </div>
  );
}
