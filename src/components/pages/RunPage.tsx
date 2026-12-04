import { ReadinessRail } from "@/components/ReadinessRail";
import { LIVE_TABS } from "@/components/contestTabs";
import { ORIGINALITY_CSV_FORMAT, csvFormatOf } from "@/utils/csvFormats";
import type { CSVFormatInfo } from "@/components/GenericCSVUpload";
import { Button, Select } from "@/components/ui";
import { UploadIcon } from "@/components/ui/icons";
import { collateral } from "@/utils/constants";
import { CONTEST_COPY } from "@/utils/contestCopy";
import { useState, type ReactNode } from "react";

/** The upload format of each live contest, the same objects its upload dialog shows. */
const FORMATS: Record<string, CSVFormatInfo> = {
  round3: ORIGINALITY_CSV_FORMAT,
  "zcash-q4": csvFormatOf("zcash-q4"),
};

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <li className="rounded-lg bg-surface p-6 shadow-card">
      <div className="flex items-baseline gap-3">
        <span
          aria-hidden
          className="flex size-6 shrink-0 items-center justify-center rounded-full bg-sunken font-mono text-label text-ink-3"
        >
          {n}
        </span>
        <h2 className="text-title font-medium">{title}</h2>
      </div>
      <div className="mt-3 pl-9">{children}</div>
    </li>
  );
}

interface RunPageProps {
  /** Opens a contest's workspace; `upload` also opens its upload dialog there. */
  onOpenContest: (contestId: string, options?: { upload?: boolean }) => void;
}

/**
 * InfoFi's "Run your agent" page. A run happens inside a contest's workspace (its run panel holds
 * the file and the trade actions), so this page sets the reader up for one: the wallet steps,
 * the file format of the contest they pick, and what each of the four steps does.
 */
export function RunPage({ onOpenContest }: RunPageProps) {
  const [contestId, setContestId] = useState<string>(LIVE_TABS[0]?.id ?? "round3");
  const contest = LIVE_TABS.find((tab) => tab.id === contestId) ?? LIVE_TABS[0];
  const format = contest ? FORMATS[contest.id] : undefined;
  const copy = contest ? CONTEST_COPY[contest.id] : undefined;

  return (
    <div className="space-y-8">
      <div className="max-w-2xl">
        <h1 className="text-display font-medium">Run your agent.</h1>
        <p className="mt-3 text-lede text-ink-3">
          Upload its predictions as a CSV. You see them against the market before anything trades.
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-body font-medium text-ink">Contest</span>
        <Select
          className="w-full sm:w-96"
          placeholder="Pick a live contest"
          options={LIVE_TABS.map((tab) => ({ id: tab.id, text: `${tab.label} · live` }))}
          selectedId={contestId}
          onChange={(id) => id && setContestId(id)}
        />
        {copy && <p className="text-body text-ink-3">{copy.question}</p>}
      </div>

      <ReadinessRail />

      <ol className="grid gap-4">
        <Step n={1} title="Upload your predictions">
          {format ? (
            <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <div className="space-y-4">
                <p className="text-body text-ink-2">{format.description}</p>
                <p className="text-data text-ink-3">
                  Leave out a row, or leave its {format.valueColumn} empty, and nothing trades for
                  it. The file is read in this browser.
                </p>
                {contest && (
                  <Button
                    variant="primary"
                    iconLeft={<UploadIcon />}
                    onClick={() => onOpenContest(contest.id, { upload: true })}
                  >
                    Upload for {contest.label}
                  </Button>
                )}
              </div>
              <div>
                <p className="text-label text-ink-3">Columns</p>
                <code className="mt-1 inline-block rounded-sm bg-sunken px-2 py-1 font-mono text-data text-ink">
                  {format.headers}
                </code>
                <p className="mt-3 text-label text-ink-3">Example</p>
                <pre className="mt-1 overflow-x-auto rounded-md bg-sunken p-3 font-mono text-data leading-6 text-ink-2">
                  {[format.headers, ...format.exampleRows].join("\n")}
                </pre>
                <p className="mt-2 text-data text-ink-3">
                  The upload dialog also has a full sample file to download.
                </p>
              </div>
            </div>
          ) : (
            <p className="text-body text-ink-3">Open the contest to see its file format.</p>
          )}
        </Step>

        <Step n={2} title="Your file against the market">
          <p className="max-w-[68ch] text-body text-ink-2">
            Once loaded, the contest&rsquo;s table puts your number beside the market&rsquo;s price
            for every outcome, with the difference between them. That gap is what a run trades on.
          </p>
        </Step>

        <Step n={3} title="Run the strategy">
          <p className="max-w-[68ch] text-body text-ink-2">
            Press Start trading in the contest&rsquo;s run panel. The run trades each market toward
            your number in batches from your trade wallet, paid in {collateral.symbol}. Sell all
            positions, in the same panel, exits them again.
          </p>
        </Step>

        <Step n={4} title="Redeem">
          <p className="max-w-[68ch] text-body text-ink-2">
            When the contest settles, Redeem in the same panel turns winning positions back into{" "}
            {collateral.symbol}. Payouts you have not claimed yet are listed at the top of every
            page.
          </p>
        </Step>
      </ol>

      {contest && (
        <Button onClick={() => onOpenContest(contest.id)}>Open {contest.label}</Button>
      )}
    </div>
  );
}
