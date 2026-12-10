import { Badge, Button, Card } from "@/components/ui";
import { useUnclaimedClaims } from "@/hooks/useUnclaimedClaims";
import { useContestTabStore } from "@/stores/contestTabStore";

interface UnclaimedPayoutsProps {
  /** Bring the markets view forward — a claim opened from the leaderboard has nowhere to land. */
  onOpenMarkets: () => void;
}

/**
 * Settled contests this participant still holds winning positions in.
 *
 * Nothing else in the app knows this. Each contest tab reads only its own balances, and `Tab`
 * mounts a contest only once it has been clicked — so a payout waiting in one of the four archived
 * contests is invisible until you go looking for it. Four of six contests are archived, which makes
 * that the common case rather than an edge case.
 *
 * Silent unless it has something to say: no loading state, no "nothing to claim", nothing at all
 * while the scan is still out. This sits above every page, so a row here has to earn its space —
 * and a board that is usually empty is one people stop reading. The scan behind it waits for the
 * page to go quiet (`usePageIdle`) rather than competing with it.
 *
 * Only rows that lead somewhere are listed. A claim stranded on the deprecated wallet in a contest
 * that cannot redeem from it is not shown, because there is nothing the reader could do about it.
 */
export const UnclaimedPayouts = ({ onOpenMarkets }: UnclaimedPayoutsProps) => {
  const { claims, isUseOldWallet, selectWallet } = useUnclaimedClaims();
  const requestTab = useContestTabStore((s) => s.requestTab);

  if (claims.length === 0) return null;

  const openClaim = (contestId: string, isDeprecated: boolean) => {
    // The tab reads balances from whichever wallet is selected, so the claim has to be the
    // selected one before the panel mounts or its redeem button will not be there.
    selectWallet(isDeprecated);
    requestTab(contestId);
    onOpenMarkets();
  };

  return (
    <Card flush>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-rule px-6 py-3">
        <h2 className="text-body font-semibold text-ink">Unclaimed payouts</h2>
        <p className="text-body text-ink-3">
          Settled contests you still hold winning positions in.
        </p>
      </div>

      <ul className="divide-y divide-rule">
        {claims.map(({ contest, isDeprecated }) => (
          <li
            key={`${contest.id}-${isDeprecated}`}
            className="flex flex-wrap items-center gap-x-3 gap-y-2 px-6 py-3"
          >
            <span className="text-body font-semibold text-ink">{contest.label}</span>
            {isDeprecated && <Badge tone="short">Deprecated wallet</Badge>}
            <Button
              size="sm"
              variant="success"
              className="ml-auto"
              onClick={() => openClaim(contest.id, isDeprecated)}
            >
              {isDeprecated !== isUseOldWallet ? "Switch wallet and open" : "Open"}
            </Button>
          </li>
        ))}
      </ul>
    </Card>
  );
};
