import { Component, type ReactNode, type RefObject } from "react";

/** A search box the reader has typed in, or stands in: what it takes to put that back */
export interface Typed {
  box: string;
  value: string;
  /** Its cursor, when it had the focus */
  cursor: [start: number, end: number] | null;
}

/** A page's search boxes, each with a name that is the same after a redraw */
function boxes(root: HTMLElement): Map<string, HTMLInputElement> {
  const found = new Map<string, HTMLInputElement>();
  for (const input of root.querySelectorAll<HTMLInputElement>('input[type="search"]')) {
    const name = `${input.closest("label")?.className ?? ""}|${input.placeholder}`;
    let nth = 0;
    while (found.has(`${name}|${nth}`)) nth++;
    found.set(`${name}|${nth}`, input);
  }
  return found;
}

export function readTyped(root: HTMLElement): Typed[] {
  return [...boxes(root)]
    .map(([box, input]): Typed => {
      const end = input.value.length;
      const focused = document.activeElement === input;
      return {
        box,
        value: input.value,
        cursor: focused ? [input.selectionStart ?? end, input.selectionEnd ?? end] : null,
      };
    })
    .filter(({ value, cursor }) => value || cursor);
}

/**
 * Puts `typed` back into a freshly drawn page. Some parts of a page are drawn only when they come
 * into view, so a box that is not there yet gets its text when it appears. What is still waiting
 * stays in `typed`, for the next redraw. Returns the function that stops the waiting.
 */
export function restoreTyped(root: HTMLElement, typed: { current: Typed[] }): () => void {
  const put = () => {
    if (!typed.current.length) return;
    const drawn = boxes(root);
    const waiting: Typed[] = [];
    const ready: Array<[HTMLInputElement, Typed]> = [];
    for (const entry of typed.current) {
      const input = drawn.get(entry.box);
      if (input) ready.push([input, entry]);
      else waiting.push(entry);
    }
    typed.current = waiting;
    for (const [input, { value, cursor }] of ready) {
      if (value && !input.value) {
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true })); // a ranking filters as you type
      }
      // Not if the reader has moved on to something else meanwhile
      if (cursor && (!document.activeElement || document.activeElement === document.body)) {
        input.focus({ preventScroll: true });
        input.setSelectionRange(...cursor);
      }
    }
  };
  put();
  if (!typed.current.length) return () => {};
  const observer = new MutationObserver(() => {
    put();
    if (!typed.current.length) observer.disconnect();
  });
  observer.observe(root, { childList: true, subtree: true });
  return () => observer.disconnect();
}

interface Props {
  /** The page's root, whose markup is thrown away when its data changes */
  root: RefObject<HTMLElement | null>;
  /** Told what was typed, for the page to put back once it has drawn itself */
  onTyped: (typed: Typed[]) => void;
  children: ReactNode;
}

/**
 * Reads the search boxes just before React throws a page's old markup away. A class, because only
 * `getSnapshotBeforeUpdate` runs at that moment: by the time an effect is cleaned up the boxes are
 * out of the document and the focus is gone.
 */
export class KeepTyped extends Component<Props> {
  getSnapshotBeforeUpdate() {
    if (this.props.root.current) this.props.onTyped(readTyped(this.props.root.current));
    return null;
  }
  componentDidUpdate() {}
  render() {
    return this.props.children;
  }
}
