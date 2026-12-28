import { type PointerEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { BackIcon, CheckIcon, CloseIcon, CopyIcon, ForwardIcon, MinusIcon, PlusIcon } from "./icons";
import { actions } from "./store";

const MOST = 12;
const STEP = 1.4;
/** `scale` is 1 when the whole picture fits on the screen; `x` and `y` are how far it was dragged from the middle. */
type View = { scale: number; x: number; y: number };
const WHOLE: View = { scale: 1, x: 0, y: 0 };

/** A picture that opens large when clicked, along with the others beside it. */
export function Thumb({ images, at, alt }: { images: string[]; at: number; alt: string }) {
  return (
    <button type="button" className="thumb" aria-label={`Ampliar ${alt || "imagem"}`} onClick={() => actions.overlay({ type: "picture", images, at })}>
      <img src={images[at]} alt={alt} draggable={false} />
    </button>
  );
}

async function asPng(image: HTMLImageElement): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  canvas.getContext("2d")!.drawImage(image, 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("sem imagem"))), "image/png"));
}

export function PictureContent({ images, at }: { images: string[]; at: number }) {
  const [index, setIndex] = useState(at);
  const [view, setView] = useState(WHOLE);
  /** Pixels on the screen for each one of the picture, when it fits. */
  const [fit, setFit] = useState(1);
  const [copied, setCopied] = useState<"done" | "failed" | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const drag = useRef<{ x: number; y: number; moved: boolean; picture: boolean } | null>(null);

  const measure = () => image.current?.naturalWidth && setFit(image.current.offsetWidth / image.current.naturalWidth);
  const within = ({ scale, x, y }: View): View => {
    const room = (picture: number, screen: number) => Math.max(0, (picture * scale - screen) / 2);
    const [w, h] = [room(image.current!.offsetWidth, stage.current!.clientWidth), room(image.current!.offsetHeight, stage.current!.clientHeight)];
    return { scale, x: Math.min(w, Math.max(-w, x)), y: Math.min(h, Math.max(-h, y)) };
  };
  /** Zooms keeping still what is under the pointer, or the middle without one. */
  const zoom = (to: (scale: number) => number, point?: { clientX: number; clientY: number }) =>
    setView((v) => {
      const scale = Math.min(MOST, Math.max(1, to(v.scale)));
      const [x, y] = point ? [point.clientX - window.innerWidth / 2, point.clientY - window.innerHeight / 2] : [0, 0];
      return within({ scale, x: x - ((x - v.x) * scale) / v.scale, y: y - ((y - v.y) * scale) / v.scale });
    });
  const go = (by: number) => {
    setIndex((i) => (i + by + images.length) % images.length);
    setView(WHOLE);
    setCopied(null);
  };
  const copy = () => {
    // The picture goes as a promise because WebKit only takes it during the click
    const item = new ClipboardItem({ "image/png": asPng(image.current!) });
    navigator.clipboard.write([item]).then(() => setCopied("done"), () => setCopied("failed"));
    setTimeout(() => setCopied(null), 1800);
  };

  const latest = useRef({ zoom, go });
  latest.current = { zoom, go };
  useLayoutEffect(() => stage.current!.focus(), []);
  useEffect(() => {
    const el = stage.current!;
    // Not through React, which cannot stop the page from zooming too
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      // Pinching a trackpad arrives as a wheel with Ctrl, in smaller steps
      latest.current.zoom((s) => s * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), e);
    };
    const keys = (e: KeyboardEvent) => {
      const { zoom, go } = latest.current;
      if (e.key === "+" || e.key === "=") zoom((s) => s * STEP);
      else if (e.key === "-") zoom((s) => s / STEP);
      else if (e.key === "0") setView(WHOLE);
      else if (e.key === "ArrowLeft" && images.length > 1) go(-1);
      else if (e.key === "ArrowRight" && images.length > 1) go(1);
      else return;
      e.preventDefault();
    };
    const resized = () => {
      measure();
      setView(WHOLE);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    window.addEventListener("keydown", keys);
    window.addEventListener("resize", resized);
    return () => {
      el.removeEventListener("wheel", wheel);
      window.removeEventListener("keydown", keys);
      window.removeEventListener("resize", resized);
    };
  }, [images.length]);

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, moved: false, picture: e.target === image.current };
  };
  const move = (e: PointerEvent) => {
    const from = drag.current;
    if (!from) return;
    const [dx, dy] = [e.clientX - from.x, e.clientY - from.y];
    if (!from.moved && Math.hypot(dx, dy) < 4) return;
    drag.current = { ...from, x: e.clientX, y: e.clientY, moved: true };
    setView((v) => within({ ...v, x: v.x + dx, y: v.y + dy }));
  };
  const up = (e: PointerEvent) => {
    const from = drag.current;
    drag.current = null;
    if (!from || from.moved) return;
    if (!from.picture) return actions.overlay(null);
    // To its real size, or closer when it already fits like that
    const close = fit < 0.8 ? 1 / fit : 2;
    zoom((s) => (s > 1 ? 1 : close), e);
  };

  const copying = { done: { label: "Copiada", icon: <CheckIcon /> }, failed: { label: "Não consegui copiar", icon: <CloseIcon /> }, ready: { label: "Copiar imagem", icon: <CopyIcon /> } }[copied ?? "ready"];
  return (
    <>
      <div ref={stage} className="stage" tabIndex={-1} data-zoomed={view.scale > 1 || undefined} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => (drag.current = null)}>
        <img ref={image} src={images[index]} alt="" draggable={false} onLoad={measure} style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }} />
      </div>
      <div className="controls">
        {images.length > 1 && (
          <>
            <button className="tool" aria-label="Imagem anterior" title="Anterior (←)" onClick={() => go(-1)}><BackIcon /></button>
            <span>{index + 1} de {images.length}</span>
            <button className="tool" aria-label="Próxima imagem" title="Próxima (→)" onClick={() => go(1)}><ForwardIcon /></button>
            <hr />
          </>
        )}
        <button className="tool" aria-label="Diminuir" title="Diminuir (-)" disabled={view.scale <= 1} onClick={() => zoom((s) => s / STEP)}><MinusIcon /></button>
        <button className="percent" aria-label="Ver inteira" title="Ver inteira (0)" onClick={() => setView(WHOLE)}>{Math.round(view.scale * fit * 100)}%</button>
        <button className="tool" aria-label="Aumentar" title="Aumentar (+)" disabled={view.scale >= MOST} onClick={() => zoom((s) => s * STEP)}><PlusIcon /></button>
        <hr />
        <button className="tool" aria-label={copying.label} title={copying.label} onClick={copy}>{copying.icon}</button>
        <button className="tool" aria-label="Fechar" title="Fechar (Esc)" onClick={() => actions.overlay(null)}><CloseIcon /></button>
      </div>
    </>
  );
}
