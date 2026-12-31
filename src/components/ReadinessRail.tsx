import { NetworkNote } from "@/components/OptimismAction";
import { TxStatus } from "@/components/TxStatus";
import { Button, Card, StateBox, Wait } from "@/components/ui";
import { CheckIcon } from "@/components/ui/icons";
import { DepositInterface } from "@/components/trade/DepositInterface";
import { OldWalletNotice } from "@/components/trade/OldWalletNotice";
import { useCreateTradeExecutor } from "@/hooks/useCreateTradeExecutor";
import { useOtherNetwork } from "@/hooks/useOtherNetwork";
import {
  useTradeWalletStatus,
  type ReadinessStep,
} from "@/hooks/useTradeWalletStatus";
import { cn } from "@/utils/cn";
import { collateral } from "@/utils/constants";
import { useAppKit } from "@reown/appkit/react";
import { useState } from "react";

const STEPS: Array<{ id: ReadinessStep; title: string; blurb: string }> = [
  {
    id: "connect",
    title: "Connect your wallet",
    blurb: "Optimism is the only network these contests run on.",
  },
  {
    id: "create",
    title: "Create a trade wallet",
    blurb: "A contract you own that batches hundreds of trades into one run.",
  },
  {
    id: "fund",
    title: `Add ${collateral.symbol}`,
    blurb:
      "Every market settles in it, and it earns Sky savings yield meanwhile.",
  },
];

function Marker({
  state,
  index,
}: {
  state: "done" | "current" | "todo";
  index: number;
}) {
  return (
    <span
      aria-hidden
      // The winner's step marker (deep.css .ft-step-n): 20px, sunken, ink when it is the step
      className={cn(
        "ft-step-n dp-step-n",
        state === "current" && "is-current",
        state === "done" && "is-done",
      )}
    >
      {state === "done" ? <CheckIcon width={12} height={12} /> : index + 1}
    </span>
  );
}

const STEP_IDS = STEPS.map((s) => s.id);

/**
 * Three steps stand between a new visitor and their first trade, and until now
 * none of them were named — the trade buttons were simply absent until all
 * three happened to be true. The rail states them, marks where you are, and
 * disappears entirely once you are through. Being on another network is said on the first step.
 * "step" is the short form, for right under a trade form: only the step you are on.
 */
export function ReadinessRail({ variant = "rail" }: { variant?: "rail" | "card" | "step" }) {
  const {
    step, account, tradeExecutor, isConnected, isCheckingExecutor, isExecutorUnread, lookAgain, isUseOldWallet,
  } = useTradeWalletStatus();
  const { open } = useAppKit();
  const createTradeExecutor = useCreateTradeExecutor();
  const [depositOpen, setDepositOpen] = useState(false);
  const { isElsewhere, network, problem, isAsking, askToSwitch, label } = useOtherNetwork();

  // The steps would be about a wallet that can't trade anyway
  if (isConnected && isUseOldWallet) return <OldWalletNotice />;
  if (isConnected && isExecutorUnread) {
    return (
      <StateBox
        kind="failed"
        title="Could not look up your trade wallet"
        actions={
          <Button size="sm" variant="primary" onClick={() => void lookAgain()}>
            Try again
          </Button>
        }
      >
        This page could not reach Optimism, so it can't tell if you have a trade wallet. If you have one, your money
        in it is safe.
      </StateBox>
    );
  }
  // The card is empty until this is known. "step" stands under a form that says it itself.
  if (variant === "card" && isConnected && isCheckingExecutor) {
    return (
      <p className="dp-one-note">
        <Wait>Looking up your trade wallet…</Wait>
      </p>
    );
  }
  if (step === "ready") return null;

  // Both steps left need the wallet on Optimism, so on another network that comes first: the same
  // first step, now with the switch. Not while one is under way: that asks for the switch itself.
  const mustSwitch = isElsewhere && !createTradeExecutor.isPending && !depositOpen;
  const steps = mustSwitch
    ? [
        {
          ...STEPS[0],
          title: "Switch to Optimism",
          blurb: `Your wallet is on ${network}. You can read everything from there; trading runs on Optimism.`,
        },
        ...STEPS.slice(1),
      ]
    : STEPS;
  const activeIndex = mustSwitch ? 0 : STEP_IDS.indexOf(step);
  const doneBefore = STEP_IDS.indexOf(step);
  const stateOf = (index: number) =>
    index === activeIndex ? "current" : index < doneBefore ? "done" : "todo";

  const action = (() => {
    if (mustSwitch) {
      return (
        <>
          {(problem || isAsking) && <NetworkNote className="mb-2" isAsking={isAsking} problem={problem} />}
          <Button variant="primary" size="sm" onClick={() => void askToSwitch()}>
            {label}
          </Button>
        </>
      );
    }
    if (step === "connect") {
      return (
        <Button
          variant="primary"
          size="sm"
          onClick={() => open({ view: "Connect" })}
        >
          Connect wallet
        </Button>
      );
    }
    if (step === "create") {
      return (
        <Button
          variant="primary"
          size="sm"
          loading={createTradeExecutor.isPending}
          onClick={() => account && createTradeExecutor.mutate({ account })}
        >
          Create trade wallet
        </Button>
      );
    }
    return (
      <Button variant="primary" size="sm" onClick={() => setDepositOpen(true)}>
        Add {collateral.symbol}
      </Button>
    );
  })();

  const error = (createTradeExecutor.isPending || createTradeExecutor.isError) && (
    <TxStatus
      of="create"
      busy={createTradeExecutor.isPending}
      error={createTradeExecutor.error}
      title="Could not create the trade wallet"
      onDismiss={createTradeExecutor.reset}
    />
  );
  const deposit = isConnected && account && tradeExecutor && (
    <DepositInterface
      open={depositOpen}
      onOpenChange={setDepositOpen}
      account={account}
      tradeExecutor={tradeExecutor}
    />
  );

  if (variant === "step") {
    const { title, blurb } = steps[activeIndex];
    return (
      <>
        <div className="dp-setup dp-setup--one">
          <p className="dp-setup-title">
            Step {activeIndex + 1} of {steps.length}: {title}
          </p>
          <p className="dp-setup-blurb">{blurb}</p>
          <div className="dp-setup-act">{action}</div>
          {error}
        </div>
        {deposit}
      </>
    );
  }

  // The contest page: the same steps at the top of the winner's trade card, one line each, the
  // current one with its blurb and its action
  if (variant === "card") {
    return (
      <>
        <div className="dp-setup">
          <p className="if-trade-label">Before your first trade</p>
          <ol className="dp-setup-steps">
            {steps.map((item, index) => {
              const state = stateOf(index);
              return (
                <li
                  key={item.id}
                  className={cn("dp-setup-step", `is-${state}`)}
                  aria-current={state === "current" ? "step" : undefined}
                >
                  <Marker state={state} index={index} />
                  <div className="dp-setup-body">
                    <p className="dp-setup-title">{item.title}</p>
                    {state === "current" && (
                      <>
                        <p className="dp-setup-blurb">{item.blurb}</p>
                        <div className="dp-setup-act">{action}</div>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
          {error}
        </div>
        {deposit}
      </>
    );
  }

  return (
    <>
      <Card flush>
        <ol className="flex flex-col divide-y divide-rule sm:flex-row sm:divide-x sm:divide-y-0">
          {steps.map((item, index) => {
            const state = stateOf(index);
            return (
              <li
                key={item.id}
                className={cn(
                  "flex min-w-0 flex-1 items-start gap-3 px-6 py-5",
                  state === "todo" && "opacity-55",
                )}
                aria-current={state === "current" ? "step" : undefined}
              >
                <Marker state={state} index={index} />
                <div className="min-w-0 flex-1">
                  <p
                    className={cn(
                      "text-body font-semibold",
                      state === "current" ? "text-ink" : "text-ink-2",
                    )}
                  >
                    {item.title}
                  </p>
                  <p className="mt-1 text-body text-ink-3">{item.blurb}</p>
                  {state === "current" && (
                    <div className="mt-2.5">{action}</div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>

        {error && <div className="border-t border-rule p-4">{error}</div>}
      </Card>

      {deposit}
    </>
  );
}
