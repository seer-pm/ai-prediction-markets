import { pillButtonClass } from "@seer-pm/ui-kit";
import { useAppKit } from "@reown/appkit/react";
import { Spin } from "@/components/ui/StateBox";
import { useEffect } from "react";
import { useAccount } from "wagmi";
import { useWalletRequestStore } from "@/stores/walletRequestStore";

const RECONNECT_STARTS_MS = 50;

/** The winner's "Connect wallet": the white pill in the top bar, a full-width pill in the menu sheet. */
export const WalletConnect = ({ block = false }: { block?: boolean }) => {
  const { status } = useAccount();
  const { open } = useAppKit();
  const { requested, clear } = useWalletRequestStore();

  // Pressed before the wallet code was here (src/FirstScreen.tsx). A wallet that was connected
  // before comes back by itself, and then nothing needs to open: wait for that to be settled. It
  // starts just after the first render, hence the moment's delay.
  useEffect(() => {
    if (!requested || status !== "disconnected") return;
    const timer = setTimeout(() => {
      clear();
      void open({ view: "Connect" });
    }, RECONNECT_STARTS_MS);
    return () => clearTimeout(timer);
  }, [requested, status, clear, open]);
  const isConnecting = status === "connecting" || requested;

  return (
    <button
      type="button"
      className={block ? "ef-btn ef-btn--neutral ef-btn--pill ef-btn--block" : pillButtonClass}
      aria-busy={isConnecting || undefined}
      onClick={() => open({ view: "Connect" })}
    >
      {isConnecting ? (
        <>
          <Spin />
          Connecting
        </>
      ) : (
        "Connect wallet"
      )}
    </button>
  );
};
