import { Unread, Wait } from "@/components/ui/StateBox";
import { WalletConnect } from "@/components/WalletConnect";
import { useUnclaimedClaims } from "@/hooks/useUnclaimedClaims";
import { collateral } from "@/utils/constants";
import type { Settlement } from "./live/types";

interface Props {
  contest: { id: string; label: string };
  /** How far its result is in; undefined when its source did not load */
  settlement: Settlement | undefined;
  /** Opens the contest, whose trade card holds its Redeem */
  onOpenContest: (contestId: string) => void;
}

const InfoIcon = () => (
  <svg className="ef-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9" />
    <path d="M12 16v-4M12 8h.01" />
  </svg>
);

/**
 * The Run page for a contest that has ended: no upload / preview / run steps, only the redeem part.
 * Redeeming itself stays in the contest's own panel (its trade card), so this says whether the result
 * is in and what the connected wallet holds, and opens the contest with the right trade wallet
 * selected — the same reads and wallet switch as the Unclaimed payouts banner.
 */
export function RunEndedView({ contest, settlement, onOpenContest }: Props) {
  const { account, scan, claims, isUseOldWallet, selectWallet, walletsKnown, hasTradeWallet } =
    useUnclaimedClaims();
  const symbol = collateral.symbol;
  const waiting = settlement === "none";
  // The current wallet first: the scan lists it before the deprecated one
  const claim = claims.find((c) => c.contest.id === contest.id);
  const switches = !!claim && claim.isDeprecated !== isUseOldWallet;

  const status =
    settlement === "all"
      ? `${contest.label} has ended and its result is in. Winning positions redeem for ${symbol}.`
      : settlement === "some"
        ? `${contest.label} has ended and part of its result is in. The markets that have settled redeem for ${symbol}.`
        : waiting
          ? `${contest.label} has ended. Its result is not in yet, and redeeming opens once it is.`
          : `${contest.label} has ended. Winning positions redeem for ${symbol} once its result is in.`;

  // The scan only looks at settled markets, so before any result is in it has nothing to say
  const held = waiting
    ? "Your positions stay in your trade wallet until then."
    : !account
      ? "Connect your wallet to see whether you hold anything to redeem here."
      : !walletsKnown
        ? <Wait>Checking your trade wallet…</Wait>
        : !hasTradeWallet
          ? "This wallet has no trade wallet, so it holds nothing to redeem here."
          : claim
            ? claim.isDeprecated
              ? "Your deprecated trade wallet holds winning positions here."
              : "Your trade wallet holds winning positions here."
            : scan.isError
              ? <Unread onRetry={scan.refetch} isRetrying={scan.isFetching}>Your trade wallet could not be checked.</Unread>
              : !scan.data
                ? <Wait>Checking your trade wallet…</Wait>
                : settlement === "some"
                  ? "Your trade wallet holds nothing to redeem in the markets settled so far."
                  : "Your trade wallet holds nothing to redeem here.";

  const open = () => {
    if (claim) selectWallet(claim.isDeprecated);
    onOpenContest(contest.id);
  };

  return (
    <section className="rn-endview" aria-labelledby="rn-end-h">
      <h2 className="sa-h2" id="rn-end-h">
        Redeem
      </h2>
      <p className="sa-notice rn-end-status" role="status">
        <InfoIcon />
        <span>{status}</span>
      </p>
      <p className="ef-label rn-end-label">Your positions</p>
      <p className="rn-end-held" aria-live="polite">
        {held}
      </p>
      <div className="rn-run">
        <button type="button" className="ef-btn ef-btn--primary ef-btn--pill" disabled={waiting} onClick={open}>
          {switches ? "Switch wallet and redeem →" : `Redeem in ${contest.label} →`}
        </button>
        {waiting && (
          <button type="button" className="ef-btn ef-btn--neutral ef-btn--pill" onClick={() => onOpenContest(contest.id)}>
            Open {contest.label}
          </button>
        )}
        {!account && !waiting && <WalletConnect />}
      </div>
      {!waiting && (
        <p className="dp-hint rn-end-hint">
          The Redeem button is on the contest&apos;s Trade card, once your wallet holds something to redeem.
        </p>
      )}
    </section>
  );
}
