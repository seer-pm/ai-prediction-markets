import * as Popover from "@radix-ui/react-popover";
import { NetworkNote } from "@/components/OptimismAction";
import { Avatar, Badge, Button, Skeleton, Unread } from "@/components/ui";
import { ChevronDownIcon, ExternalIcon } from "@/components/ui/icons";
import { useCheckOldTradeExecutorCreated } from "@/hooks/useCheckTradeExecutorCreated";
import { useOtherNetwork } from "@/hooks/useOtherNetwork";
import { useProfiles } from "@/hooks/useProfiles";
import { useTradeWalletStatus } from "@/hooks/useTradeWalletStatus";
import { useWalletStore } from "@/stores/walletStore";
import { CHAIN_ID, collateral, SUPPORTED_CHAINS } from "@/utils/constants";
import { superbridgeSusdsUrl } from "@/utils/susdsBridge";
import { formatAddress, formatTokenAmount } from "@/utils/format";
import { useMemo, useState } from "react";
import { useDisconnect } from "wagmi";
import { DepositInterface } from "./DepositInterface";
import { WithdrawInterface } from "./WithdrawInterface";

const EXPLORER = SUPPORTED_CHAINS[CHAIN_ID].blockExplorers.default.url;

/**
 * The trade wallet lives in the header once it exists, so its balance is
 * always on screen while you read a table. It used to be a full-width dark
 * card pushing the actual content down the page.
 */
export function TradeWalletMenu() {
  const {
    account, tradeExecutor, isCreated, isExecutorUnread, lookAgain, balance, isBalanceLoading, isBalanceUnread, readBalance,
    isUseOldWallet,
  } = useTradeWalletStatus();
  const toggleIsUseOldWallet = useWalletStore((s) => s.toggleIsUseOldWallet);
  // Only surfaced to accounts that actually deployed one — there is nothing to
  // switch to otherwise, and naming it just raises a question new users can do
  // nothing with.
  const { data: oldExecutor } = useCheckOldTradeExecutorCreated(account);
  const hasDeprecatedWallet = !!oldExecutor?.isCreated;
  const { disconnect } = useDisconnect();
  const { isElsewhere, network, problem, isAsking, askToSwitch, label } = useOtherNetwork();

  const [depositOpen, setDepositOpen] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);

  // Above the early return, like every other hook here. An undefined account looks up nothing.
  const profiles = useProfiles(useMemo(() => (account ? [account] : []), [account]));
  const profile = account ? profiles[account.toLowerCase()] : undefined;

  if (!account) return null;

  return (
    <>
      <Popover.Root>
        <Popover.Trigger
          className="ef-pill-btn"
          title={isElsewhere ? `Your wallet is on ${network}` : undefined}
        >
          <Avatar address={account} src={profile?.avatarUrl} size={22} />
          {isCreated ? (
            isBalanceLoading ? (
              <span role="status" aria-label="Reading your balance">
                <Skeleton width={64} height={14} />
              </span>
            ) : isBalanceUnread ? (
              <span className="text-ink-2">{formatAddress(account)}</span>
            ) : (
              <span className="font-mono font-semibold text-ink">
                {formatTokenAmount(balance, collateral.decimals)}
                <span className="ml-1 text-ink-3">{collateral.symbol}</span>
              </span>
            )
          ) : (
            <span className="text-ink-2">{formatAddress(account)}</span>
          )}
          {isElsewhere && (
            <span className="dp-net-dot" role="img" aria-label={`Your wallet is on ${network}`} />
          )}
          <ChevronDownIcon className="text-ink-4" />
        </Popover.Trigger>

        <Popover.Portal>
          <Popover.Content
            align="end"
            sideOffset={6}
            collisionPadding={12}
            className="dp-wallet-menu z-50 w-80 rounded-lg bg-overlay shadow-pop"
          >
            <div className="border-b border-rule px-4 py-3">
              <p className="text-label font-semibold text-ink-3">
                Connected account
              </p>
              <div className="mt-2 flex items-center gap-2.5">
                <Avatar address={account} src={profile?.avatarUrl} size={32} />
                <div className="min-w-0">
                  {profile?.displayName && (
                    <p className="truncate text-body font-semibold text-ink">
                      {profile.displayName}
                    </p>
                  )}
                  <p className="font-mono text-body text-ink-3">{formatAddress(account, 10, 8)}</p>
                </div>
              </div>
            </div>

            {isElsewhere && (
              <div className="border-b border-rule px-4 py-3">
                <p className="dp-net-name">{network.replace(/^a/, "A")}</p>
                <NetworkNote className="mt-2" isAsking={isAsking} problem={problem} title="Trading needs Optimism">
                  You can read everything from here. Trading and your trade wallet need Optimism.
                </NetworkNote>
                <Button
                  size="sm"
                  variant="primary"
                  fullWidth
                  className="mt-3"
                  onClick={() => void askToSwitch()}
                >
                  {label}
                </Button>
              </div>
            )}

            {isExecutorUnread && (
              <div className="border-b border-rule px-4 py-3 text-body text-ink-2">
                <Unread onRetry={lookAgain}>Could not look up your trade wallet.</Unread>
              </div>
            )}

            {isCreated && tradeExecutor && (
              <div className="border-b border-rule px-4 py-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-label font-semibold text-ink-3">
                    Trade wallet
                  </p>
                  {isUseOldWallet && <Badge tone="short">Deprecated</Badge>}
                </div>

                <a
                  href={`${EXPLORER}/address/${tradeExecutor}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 inline-flex items-center gap-1 font-mono text-body text-primary transition-colors hover:text-primary-hover"
                >
                  {formatAddress(tradeExecutor, 10, 8)}
                  <ExternalIcon width={12} height={12} />
                </a>

                <div className="mt-3 flex items-baseline justify-between">
                  <a
                    // Sky's Optimism savings widget swaps through Spark's drained PSM3; the native bridge works.
                    href={superbridgeSusdsUrl("toOptimism")}
                    title="Bridge sUSDS in from Ethereum"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-body text-ink-3 underline underline-offset-2 hover:text-ink"
                  >
                    {collateral.symbol} balance
                  </a>
                  {isBalanceLoading ? (
                    <Skeleton width={80} height={16} />
                  ) : isBalanceUnread ? (
                    <Unread onRetry={readBalance} className="text-body">Could not read it.</Unread>
                  ) : (
                    <span className="font-mono text-lede font-bold text-ink">
                      {formatTokenAmount(balance, collateral.decimals)}
                    </span>
                  )}
                </div>

                <div className="mt-3 flex gap-2">
                  {!isUseOldWallet && (
                    <Button size="sm" fullWidth onClick={() => setDepositOpen(true)}>
                      Deposit
                    </Button>
                  )}
                  <Button size="sm" fullWidth onClick={() => setWithdrawOpen(true)}>
                    Withdraw
                  </Button>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between px-4 py-2.5">
              {hasDeprecatedWallet ? (
                <button
                  type="button"
                  onClick={() => toggleIsUseOldWallet()}
                  className="cursor-pointer text-body text-ink-3 transition-colors hover:text-ink"
                >
                  {isUseOldWallet ? "Use current wallet" : "Use deprecated wallet"}
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                onClick={() => disconnect()}
                className="cursor-pointer text-body font-medium text-short transition-colors hover:opacity-75"
              >
                Disconnect
              </button>
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>

      {tradeExecutor && (
        <>
          <DepositInterface
            open={depositOpen}
            onOpenChange={setDepositOpen}
            account={account}
            tradeExecutor={tradeExecutor}
          />
          <WithdrawInterface
            open={withdrawOpen}
            onOpenChange={setWithdrawOpen}
            account={account}
            tradeExecutor={tradeExecutor}
          />
        </>
      )}
    </>
  );
}
