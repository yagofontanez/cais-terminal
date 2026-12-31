import { type ReactNode, useEffect, useRef, useState } from "react";
import { MicButton, useDictation, VoiceProblem } from "./Dictation";
import { CloseIcon, SendIcon } from "./icons";
import { mac } from "./platform";
import { cancel, finish } from "./voice";

const VOICE = "pointed";
type Props = {
  children: ReactNode;
  label: string;
  hint: string;
  busy: boolean;
  /** Without this, there is nothing to send unless something is written. */
  ready?: boolean;
  /** Takes the keyboard as soon as it appears. */
  eager?: boolean;
  send: (said: string) => void;
  close: () => void;
};

/** What to do with what was shown on the site, written or spoken. */
export function PreviewAsk({ children, label, hint, busy, ready, eager, send, close }: Props) {
  const [said, setSaid] = useState("");
  const [focused, setFocused] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (eager) field.current?.focus();
  }, []);
  const { voice, start } = useDictation(VOICE, focused && !busy, field, setSaid);
  const speaking = !!voice && voice.is !== "failed";
  const able = !busy && !speaking && (ready || !!said.trim());
  return (
    <form className="request" onSubmit={(e) => (e.preventDefault(), able && send(said))}>
      {children}
      <div>
        <textarea
          ref={field}
          rows={1}
          data-voice
          aria-label={label}
          placeholder={speaking ? "Pode falar" : mac ? `${hint} Digite ou segure ⌥ direita` : hint}
          value={said}
          readOnly={speaking || busy}
          onChange={(e) => setSaid(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              if (speaking) cancel(VOICE);
              else close();
            } else if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (speaking) finish(VOICE);
              else e.currentTarget.form!.requestSubmit();
            }
          }}
        />
        {mac && <MicButton id={VOICE} voice={voice} start={start} />}
        <button className="send" aria-label="Enviar pedido" disabled={!able}><SendIcon /></button>
        <button type="button" className="tool" aria-label="Desistir" title="Desistir" onClick={close}><CloseIcon /></button>
      </div>
      <VoiceProblem id={VOICE} voice={voice} />
    </form>
  );
}
