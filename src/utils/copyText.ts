/** Copies `text`; false when the browser allows neither way, so the caller can show it instead */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const box = document.createElement("textarea");
    box.value = text;
    box.style.position = "fixed";
    box.style.opacity = "0";
    const focused = document.activeElement as HTMLElement | null;
    document.body.appendChild(box);
    try {
      box.select();
      return document.execCommand("copy");
    } catch {
      return false;
    } finally {
      box.remove();
      focused?.focus?.({ preventScroll: true });
    }
  }
}
