import { useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

type State = "idle" | "copied" | "refused";

/** Selects `el`'s text, and copies it the old way where the browser still can */
function copySelected(el: HTMLElement): boolean {
  const selection = window.getSelection();
  if (!selection) return false;
  selection.selectAllChildren(el);
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  }
}

interface Props {
  text: string;
  /** The button's words: "Copy message" */
  button: string;
}

/**
 * A text to paste somewhere else, with its copy button. Only its first paragraph shows until the
 * reader asks for the rest; the button always copies all of it. A refused clipboard leaves the whole
 * text open and selected.
 */
export function CopyText({ text, button }: Props) {
  const box = useRef<HTMLParagraphElement>(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<State>("idle");
  useEffect(() => {
    if (state !== "copied") return;
    const timer = setTimeout(() => setState("idle"), 2000);
    return () => clearTimeout(timer);
  }, [state]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      // Only text on the page can be selected, so all of it has to be there first
      flushSync(() => setOpen(true));
      if (box.current && copySelected(box.current)) {
        setOpen(open);
        setState("copied");
      } else setState("refused");
    }
  };

  return (
    <div className="rn-copy">
      <p className="rn-copy-text" id={id} ref={box}>
        {open ? text : text.split("\n\n")[0]}
      </p>
      <div className="rn-copy-acts">
        <button type="button" className="ef-btn ef-btn--primary ef-btn--pill rn-copy-btn" onClick={copy}>
          {state === "copied" ? "Copied" : button}
        </button>
        <button type="button" className="rn-copy-more" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
          {open ? "Show less" : "See the whole message"}
        </button>
      </div>
      <p className="rn-copy-note" role="status">
        {state === "copied" && <span className="ef-sr-only">Copied</span>}
        {state === "refused" && (
          <span className="rn-copy-refused">
            Your browser did not allow the copy. The text is selected, so you can copy it by hand.
          </span>
        )}
      </p>
    </div>
  );
}
