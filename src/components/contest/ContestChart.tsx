import MarketChart, { ChartShell, type ChartKeys, type ChartLine } from "@/components/MarketChart";
import { EmptyState, ErrorPanel, Skeleton } from "@/components/ui";
import type { ReactElement, ReactNode } from "react";
import { createPortal } from "react-dom";
import { useContest } from "./contestState";

interface ContestChartProps {
  /**
   * `undefined` means the chart has not arrived yet; `[]` means it arrived with nothing to draw.
   * Every tab keeps that distinction, and this card depends on it — see the render below.
   */
  data: ChartLine[] | undefined;
  isLoading: boolean;
  /**
   * The chart request's failure, if it failed. Without it a failed request is indistinguishable
   * from one still in flight — both have no data — and the card would skeleton forever.
   */
  error?: Error | null;
  /** Asks for it again after a failure */
  onRetry?: () => unknown;
  title: string;
  description?: string;
  /**
   * The charted market's own volume and pool depth, for a chart that draws one market of several
   * (Round 2 · L2's repository). A chart of the whole contest leaves them out: the page's stats row
   * prints the contest's totals, with the volume refresh beside them.
   */
  volume?: string | ReactElement;
  liquidity?: string | ReactElement;
  actions?: ReactNode;
  /** How the legend reads each series' latest price. Weights by default. */
  formatValue?: (value: number) => string;
  /** The legend's wording, as the page's ranking legend words it. Keep it a module constant. */
  keys?: ChartKeys;
}

/**
 * The contest's prices over time, every market on one chart, shared by every contest panel.
 *
 * On the contest page it draws in the page's own slot above the ranking (`chartSlot`), so it reads
 * before the list; elsewhere it stays where the panel puts it.
 */
export function ContestChart(props: ContestChartProps) {
  const { chartSlot } = useContest();
  const card = <ContestChartCard {...props} />;
  return chartSlot ? createPortal(card, chartSlot) : card;
}

function ContestChartCard({
  data,
  isLoading,
  error,
  onRetry,
  title,
  description,
  volume,
  liquidity,
  actions,
  formatValue,
  keys,
}: ContestChartProps) {
  if (data && data.length > 0) {
    return (
      <MarketChart
        data={data}
        title={title}
        description={description}
        totalVolumeMarket={volume}
        liquidity={liquidity}
        actions={actions}
        formatValue={formatValue}
        keys={keys}
      />
    );
  }

  return (
    <ChartShell title={title} description={description} actions={actions} keys={keys}>
      {error ? (
        <ErrorPanel title="The chart could not be loaded" error={error} onRetry={onRetry} isRetrying={isLoading} />
      ) : /*
         * `!data` counts as loading, and not only `isLoading`. A chart query is disabled until the
         * tab knows which markets to ask about, and React Query derives `isLoading` as
         * `isPending && isFetching` — so a disabled query reports `false` while holding no data at
         * all. Keyed on `isLoading` alone this card announced "No price history yet" every time a
         * tab was opened, for as long as the market list took to arrive.
         */
        isLoading || !data ? (
        <div role="status" aria-label="Loading the chart">
          <Skeleton height={360} className="rounded-md" />
        </div>
      ) : (
        <EmptyState
          title="No price history yet"
          description="Prices appear here once these markets have traded."
        />
      )}
    </ChartShell>
  );
}
