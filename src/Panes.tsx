import { type CSSProperties, type PointerEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChatView, chatSearch } from "./Conversation";
import { CloseIcon } from "./icons";
import { isChat, type Pane, place, type Rect, type Split } from "./layout";
import { actions, currentTheme, firstInput, getState, type Project, rootOf, type Tab, useStore } from "./store";
import { terminals } from "./term";

const box = (r: Rect): CSSProperties => ({
  left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%`,
});

function TerminalView({ pane, project }: { pane: Pane; project: Project }) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const session = terminals.open(
      pane,
      { root: rootOf(pane, project), project: project.name, corona: project.corona, fontSize: getState().fontSize, theme: currentTheme(), first: firstInput.get(pane.id)?.text },
      (title) => actions.setTitle(pane.id, title),
    );
    firstInput.delete(pane.id);
    session.attach(host.current!);
    return () => session.detach();
    // the terminal belongs to the pane id; later changes reach it through restyle()
  }, [pane.id]);
  return <div className="host" ref={host} />;
}

function Divider({ split, rect }: { split: Split; rect: Rect }) {
  const row = split.dir === "row";
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const area = e.currentTarget.parentElement!.getBoundingClientRect();
    const at = row
      ? ((e.clientX - area.left) / area.width - rect.x) / rect.w
      : ((e.clientY - area.top) / area.height - rect.y) / rect.h;
    actions.resizeSplit(split.id, at);
  };
  const style: CSSProperties = row
    ? { left: `${(rect.x + rect.w * split.ratio) * 100}%`, top: `${rect.y * 100}%`, height: `${rect.h * 100}%` }
    : { top: `${(rect.y + rect.h * split.ratio) * 100}%`, left: `${rect.x * 100}%`, width: `${rect.w * 100}%` };
  return (
    <div
      className="divider"
      data-dir={split.dir}
      style={style}
      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={move}
      onDoubleClick={() => actions.resizeSplit(split.id, 0.5)}
    />
  );
}

function FindBar({ pane }: { pane: string }) {
  const [text, setText] = useState("");
  const [search] = useState(() => terminals.get(pane)?.search ?? chatSearch(pane));
  const close = () => {
    search.clearDecorations();
    actions.find(false);
  };
  return (
    <form className="find" onSubmit={(e) => e.preventDefault()}>
      <input
        autoFocus
        aria-label="Buscar"
        placeholder="Buscar aqui"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          search.findPrevious(e.target.value, { incremental: true });
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") close();
          if (e.key === "Enter") e.shiftKey ? search.findNext(text) : search.findPrevious(text);
        }}
      />
      <button type="button" aria-label="Fechar busca" onClick={close}><CloseIcon /></button>
    </form>
  );
}

export function Panes({ project, tab }: { project: Project; tab: Tab }) {
  const { overlay, finding } = useStore();
  const { panes, dividers } = place(tab.root);
  useEffect(() => {
    if (!overlay && !finding) terminals.get(tab.active)?.term.focus();
  }, [tab.active, overlay, finding]);
  return (
    <>
      {panes.map(({ pane, rect }) => (
        <section
          key={pane.id}
          className="pane"
          data-pane={pane.id}
          data-split={panes.length > 1 || undefined}
          data-active={pane.id === tab.active || undefined}
          style={box(rect)}
          onPointerDownCapture={() => actions.focusPane(pane.id)}
        >
          <div className="glass" data-chat={isChat(pane) || undefined}>
            {isChat(pane) ? <ChatView pane={pane} project={project} active={pane.id === tab.active} /> : <TerminalView pane={pane} project={project} />}
          </div>
        </section>
      ))}
      {dividers.map(({ split, rect }) => <Divider key={split.id} split={split} rect={rect} />)}
      {finding && <FindBar key={tab.active} pane={tab.active} />}
    </>
  );
}
