import { useEffect, useMemo } from "react";
import { GUIDE_PATH } from "@/utils/views";
import { GUIDES, isGuideSlug, renderGuide, type GuideSlug } from "./guides";

/** A user guide at /guide/<slug>: see ./guides.ts and src/content/guides/README.md */
interface Props {
  slug: string | null;
  active: boolean;
}

export function GuidePage({ slug, active }: Props) {
  const known = isGuideSlug(slug) ? slug : null;
  const html = useMemo(() => (known ? renderGuide(known) : ""), [known]);
  const others = (Object.keys(GUIDES) as GuideSlug[]).filter((s) => s !== known);

  useEffect(() => {
    if (!active) return;
    document.title = `${known ? GUIDES[known].title : "Guide"} · Deep by Seer`;
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (!id) return;
    // After the app's own scroll-to-top for a new page (a parent effect, which runs after this one).
    // The pictures above the section load after the jump and push it down, so it is re-aimed as
    // each one lands, for a few seconds, until the reader scrolls by themselves.
    const jump = () => document.getElementById(id)?.scrollIntoView({ block: "start" });
    const timers = [0, 300, 1000, 2500].map((ms) => window.setTimeout(jump, ms));
    const stop = () => timers.forEach((t) => window.clearTimeout(t));
    const opts = { once: true, passive: true } as const;
    window.addEventListener("wheel", stop, opts);
    window.addEventListener("touchstart", stop, opts);
    window.addEventListener("keydown", stop, opts);
    return () => {
      stop();
      window.removeEventListener("wheel", stop);
      window.removeEventListener("touchstart", stop);
      window.removeEventListener("keydown", stop);
    };
  }, [active, known]);

  return (
    <main className="sa-main dp-guide-page">
      <nav className="dp-guide-tabs" aria-label="Guides">
        {(Object.keys(GUIDES) as GuideSlug[]).map((s) => (
          <a key={s} href={`${GUIDE_PATH}/${s}`} aria-current={s === known ? "page" : undefined}>
            {GUIDES[s].title}
          </a>
        ))}
      </nav>
      {known ? (
        <article className="ef-prose dp-guide" dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <article className="ef-prose dp-guide">
          <h1>No guide here</h1>
          <p>There is no guide at this address. Pick one above.</p>
        </article>
      )}
      <p className="dp-guide-next">
        {others.map((s) => (
          <a key={s} className="sa-link" href={`${GUIDE_PATH}/${s}`}>
            {GUIDES[s].title} →
          </a>
        ))}
        <a className="sa-link" href="/">
          The contests →
        </a>
      </p>
    </main>
  );
}
