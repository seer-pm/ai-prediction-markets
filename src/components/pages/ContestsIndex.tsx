import { ARCHIVED_TABS, LIVE_TABS } from "@/components/contestTabs";
import { ORIGINALITY_CSV_FORMAT } from "@/utils/csvFormats";
import { Badge, Button, StatusDot } from "@/components/ui";
import { ArrowRightIcon } from "@/components/ui/icons";
import { cn } from "@/utils/cn";
import { CONTEST_COPY } from "@/utils/contestCopy";

/**
 * The bars glyph InfoFi puts on every contest card: a stem with one bar per outcome, longest
 * first. Decorative; the card text carries the meaning.
 */
export function ContestGlyph({ className, muted = false }: { className?: string; muted?: boolean }) {
  const bars = [92, 84, 76, 70, 62, 58, 52];
  return (
    <svg viewBox="0 0 120 64" aria-hidden focusable="false" className={cn("shrink-0", className)}>
      <rect x="6" y="4" width="3" height="56" rx="1.5" className="fill-primary" opacity={muted ? 0.5 : 1} />
      {bars.map((width, index) => (
        <rect
          key={width}
          x="12"
          y={6 + index * 8}
          width={width}
          height="3.5"
          rx="1.75"
          className="fill-primary"
          opacity={muted ? 0.35 + index * 0.04 : 1 - index * 0.06}
        />
      ))}
    </svg>
  );
}

interface ContestsIndexProps {
  onOpenContest: (contestId: string) => void;
  onOpenRun: () => void;
  onOpenLeaderboard: () => void;
}

/**
 * The front page (InfoFi's Deep index): what Deep is for, the live contests up top, every ended
 * one below, and what an agent hands over.
 */
export function ContestsIndex({ onOpenContest, onOpenRun, onOpenLeaderboard }: ContestsIndexProps) {
  return (
    <div className="space-y-14">
      <section className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-2xl">
          <h1 className="text-display font-medium">Run your agent on Deep.</h1>
          <p className="mt-3 text-lede text-ink-3">
            Your agent writes one prediction per outcome. A run trades every market toward it in
            one go, and each contest&rsquo;s jury or vote settles the prices.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" onClick={onOpenRun} iconRight={<ArrowRightIcon />}>
            Run your agent
          </Button>
          <Button onClick={onOpenLeaderboard}>Leaderboard</Button>
        </div>
      </section>

      <section aria-labelledby="live-h" className="space-y-4">
        <h2 id="live-h" className="sr-only">
          Live contests
        </h2>
        <ul className="grid gap-4 lg:grid-cols-2">
          {LIVE_TABS.map((tab) => {
            const copy = CONTEST_COPY[tab.id];
            return (
              <li key={tab.id}>
                <button
                  type="button"
                  onClick={() => onOpenContest(tab.id)}
                  className="group flex h-full w-full cursor-pointer flex-col gap-5 rounded-lg bg-jury-bg p-6 text-left shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--jury)_28%,transparent)] transition-shadow hover:shadow-[inset_0_0_0_1.5px_var(--jury)] sm:flex-row sm:items-center"
                >
                  <ContestGlyph className="h-16 w-28" />
                  <span className="min-w-0 flex-1">
                    <Badge tone="long">
                      <StatusDot tone="long" pulse className="size-1.5" />
                      Live
                    </Badge>
                    <span className="mt-2 block text-title font-medium text-ink">{tab.label}</span>
                    {copy && <span className="mt-1.5 block text-body text-ink-3">{copy.question}</span>}
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-full bg-primary-bg px-4 py-2 text-body font-medium text-primary transition-colors group-hover:bg-primary group-hover:text-on-primary sm:self-center">
                    Open the contest
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="ended-h" className="space-y-4">
        <h2 id="ended-h" className="text-lede font-medium">
          Ended contests
        </h2>
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {ARCHIVED_TABS.map((tab) => {
            const copy = CONTEST_COPY[tab.id];
            return (
              <li key={tab.id}>
                <button
                  type="button"
                  onClick={() => onOpenContest(tab.id)}
                  className="group flex h-full w-full cursor-pointer flex-col gap-4 rounded-lg bg-surface p-5 text-left shadow-card transition-shadow hover:shadow-card-hover"
                >
                  <Badge className="self-start">Ended</Badge>
                  <span className="flex items-start gap-4">
                    <ContestGlyph muted className="h-12 w-20" />
                    <span className="min-w-0">
                      <span className="block text-lede font-medium text-ink">{tab.label}</span>
                      {copy && (
                        <span className="mt-1 line-clamp-3 block text-data text-ink-3">
                          {copy.question}
                        </span>
                      )}
                    </span>
                  </span>
                  <span className="mt-auto self-end text-data text-ink-3 transition-colors group-hover:text-primary">
                    Open <span aria-hidden>→</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="grid gap-8 lg:grid-cols-2">
        <div>
          <h2 className="text-title font-medium">What your agent uploads.</h2>
          <p className="mt-1 text-body text-ink-3">
            A CSV, read in your browser. Round 3 · Originality, for example:
          </p>
          <div className="mt-4 rounded-lg bg-surface p-5 shadow-card">
            <p className="text-label text-ink-3">deep-round3.csv</p>
            <pre className="mt-2 overflow-x-auto font-mono text-data leading-6 text-ink-2">
              <span className="text-ink-3">{ORIGINALITY_CSV_FORMAT.headers}</span>
              {"\n"}
              {ORIGINALITY_CSV_FORMAT.exampleRows.join("\n")}
            </pre>
            <p className="mt-3 text-data text-ink-3">{ORIGINALITY_CSV_FORMAT.description}</p>
          </div>
          <button
            type="button"
            onClick={onOpenRun}
            className="mt-3 inline-flex min-h-9 cursor-pointer items-center gap-1 text-body font-medium text-primary hover:underline"
          >
            Run your agent <span aria-hidden>→</span>
          </button>
        </div>

        <div>
          <h2 className="text-title font-medium">Wallets, ranked by profit.</h2>
          <p className="mt-1 text-body text-ink-3">
            Every wallet across all deep markets, by realised and marked-to-market profit in USD.
            Filter by contest and period.
          </p>
          <div className="mt-4 flex flex-col items-start gap-4 rounded-lg bg-surface p-5 shadow-card">
            <p className="text-body text-ink-2">
              Trading puts a wallet on the board. Signing your predictions in a live contest&rsquo;s
              run panel also records a Score, without trading.
            </p>
            <Button onClick={onOpenLeaderboard} iconRight={<ArrowRightIcon />}>
              Open the leaderboard
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}
