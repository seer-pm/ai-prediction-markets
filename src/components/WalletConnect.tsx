import { pillButtonClass } from "@seer-pm/ui-kit";
import { useAppKit } from "@reown/appkit/react";
import { useEffect } from "react";
import { useAccount } from "wagmi";
import { useWalletRequestStore } from "@/stores/walletRequestStore";

/** The winner's "Connect wallet": the white pill in the top bar, a full-width pill in the menu sheet. */
export const WalletConnect = ({ block = false }: { block?: boolean }) => {
  const { isConnecting } = useAccount();
  const { open } = useAppKit();
  const { requested, clear } = useWalletRequestStore();

  // Pressed before the wallet code was here (src/FirstScreen.tsx)
  useEffect(() => {
    if (!requested) return;
    clear();
    void open({ view: "Connect" });
  }, [requested, clear, open]);

  return (
    <button
      type="button"
      className={block ? "ef-btn ef-btn--neutral ef-btn--pill ef-btn--block" : pillButtonClass}
      aria-busy={isConnecting || undefined}
      onClick={() => open({ view: "Connect" })}
    >
      {isConnecting ? "Connecting" : "Connect wallet"}
    </button>
  );
};
