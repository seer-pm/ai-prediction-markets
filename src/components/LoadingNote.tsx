import { Spin, StateBox } from "@/components/ui/StateBox";
import { useAfter } from "@/utils/useAfter";

/** By now a first load is usually over, also on a phone */
const SLOW_MS = 12_000;

/** In a page's place until its figures or its code are here, and what to do when they are slow */
export function LoadingNote({ children = "Reading the live prices from the markets…" }: { children?: string }) {
  const isSlow = useAfter(SLOW_MS);
  if (!isSlow) {
    return (
      <p className="sa-notice dp-loading" role="status">
        <Spin /> {children}
      </p>
    );
  }
  return (
    <div className="dp-loading">
      <StateBox
        kind="working"
        title="This takes longer than usual"
        actions={
          <button type="button" className="ef-btn ef-btn--neutral ef-btn--pill ef-btn--sm" onClick={() => window.location.reload()}>
            Reload the page
          </button>
        }
      >
        The page shows everything as soon as it is here.
      </StateBox>
    </div>
  );
}

/** What could not be loaded at all. Nothing is lost: it only reads. */
export function LoadFailed({ title, onRetry }: { title: string; onRetry: () => unknown }) {
  return (
    <div className="dp-loading dp-failed" role="presentation">
      <StateBox
        kind="failed"
        title={title}
        actions={
          <button type="button" className="ef-btn ef-btn--primary ef-btn--pill ef-btn--sm" onClick={() => void onRetry()}>
            Try again
          </button>
        }
      >
        Check your connection. Your money is not affected.
      </StateBox>
    </div>
  );
}
