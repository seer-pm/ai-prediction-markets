import { Button, StateBox } from "@/components/ui";

/** In the place of "nothing to redeem" when that is not known */
export const UnreadHoldings = ({ onRetry }: { onRetry: () => unknown }) => (
  <StateBox
    kind="failed"
    title="Could not read what you hold"
    actions={
      <Button size="sm" variant="primary" onClick={() => void onRetry()}>
        Try again
      </Button>
    }
  >
    Your tokens are safe in your trade wallet. This page could not reach Optimism to count them.
  </StateBox>
);
