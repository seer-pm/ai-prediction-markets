import { Button } from "@/components/ui";
import { useCheckNewTradeExecutorCreated } from "@/hooks/useCheckTradeExecutorCreated";
import { useWalletAccount } from "@/stores/walletHoldStore";
import { useWalletStore } from "@/stores/walletStore";

/**
 * Said wherever a trade would start while the app acts as the deprecated trade wallet, which cannot
 * trade: the buttons used to be gone without a word, and the way back was in the header's wallet menu.
 */
export function OldWalletNotice() {
  const { data: current } = useCheckNewTradeExecutorCreated(useWalletAccount());
  const hasNone = current?.isCreated === false;

  return (
    <div className="dp-old-wallet">
      <p>
        <b>You are on your old trade wallet.</b> It can&apos;t trade any more, but you can still claim and withdraw
        from it.{hasNone && " To trade, you need a new trade wallet."}
      </p>
      {/* Without a current one, the card's own steps then start at "Create a trade wallet" */}
      <Button size="sm" variant="primary" onClick={() => useWalletStore.setState({ isUseOldWallet: false })}>
        {hasNone ? "Set up a new trade wallet" : "Use current wallet"}
      </Button>
    </div>
  );
}
