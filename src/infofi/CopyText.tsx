import { useEffect, useRef, useState } from "react";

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

/** A text to paste somewhere else, with its copy button. A refused clipboard leaves the text selected. */
export function CopyText({ text, button }: Props) {
  const box = useRef<HTMLParagraphElement>(null);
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
      setState(box.current && copySelected(box.current) ? "copied" : "refused");
    }
  };

  return (
    <div className="rn-copy">
      <p className="rn-copy-text" ref={box}>
        {text}
      </p>
      <button type="button" className="ef-btn ef-btn--primary ef-btn--pill rn-copy-btn" onClick={copy}>
        {state === "copied" ? "Copied" : button}
      </button>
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
