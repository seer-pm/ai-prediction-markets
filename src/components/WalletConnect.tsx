import { pillButtonClass } from "@seer-pm/ui-kit";
import { useAppKit } from "@reown/appkit/react";
import { useAccount } from "wagmi";

/** The winner's "Connect wallet": the white pill in the top bar, a full-width pill in the menu sheet. */
export const WalletConnect = ({ block = false }: { block?: boolean }) => {
  const { isConnecting } = useAccount();
  const { open } = useAppKit();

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
