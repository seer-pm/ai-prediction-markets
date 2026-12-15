import { OptimismAction } from "@/components/OptimismAction";
import { AmountInput, Button, Dialog, ErrorPanel, Panel, Select } from "@/components/ui";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import {
  useConvertToAssets,
  useConvertToShares,
  usePsm3AvailableOut,
} from "@/hooks/useConvertSavingsTokens";
import { useCanLeave } from "@/hooks/useCanLeave";
import { useSupplyAsset } from "@/hooks/useSupplySavingsTokens";
import { useRecheckAmount } from "@/hooks/useRecheckAmount";
import { useTokenBalance } from "@/hooks/useTokenBalance";
import { useWithdrawAsset } from "@/hooks/useWithdrawSavingsTokens";
import { Token } from "@/types";
import { CHAIN_ID, collateral, COLLATERAL_TOKENS, DECIMALS } from "@/utils/constants";
import { formatAmount, safeParseUnits } from "@/utils/format";
import {
  canPsm3Pay,
  SEER_TRADE_COLLATERAL_URL,
  superbridgeSusdsUrl,
} from "@/utils/susdsBridge";
import React, { useEffect, useId, useState } from "react";
import { useForm } from "react-hook-form";
import { Address, formatUnits, parseUnits } from "viem";
import { isWalletStop } from "@/utils/walletGuard";

const STORAGE_KEY = "convert_selected_asset";

const MODES = [
  { id: "supply", label: "Buy sUSDS" },
  { id: "withdraw", label: "Sell sUSDS" },
];

interface ConvertInterfaceProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  account: Address;
}

interface ConvertFormData {
  amount: string;
  asset: Address;
}

export const ConvertInterface: React.FC<ConvertInterfaceProps> = ({
  open,
  onOpenChange,
  account,
}) => {
  const [mode, setMode] = useState("supply");
  const formId = useId();
  const isSupply = mode === "supply";
  const assets = COLLATERAL_TOKENS[CHAIN_ID].swap as Token[];

  const {
    register,
    handleSubmit,
    formState: { errors, isValid },
    watch,
    setValue,
    trigger,
    getValues,
  } = useForm<ConvertFormData>({
    mode: "onChange",
    defaultValues: {
      amount: "",
      asset:
        typeof window !== "undefined"
          ? ((localStorage.getItem(STORAGE_KEY) as Address) ?? assets[1].address)
          : assets[1].address,
    },
  });

  const [amount, asset] = watch(["amount", "asset"]);
  const currentAsset = assets.find((token) => token.address === asset);
  const inputDecimals = isSupply ? (currentAsset?.decimals ?? DECIMALS) : collateral.decimals;
  const inputSymbol = isSupply ? (currentAsset?.symbol ?? "") : collateral.symbol;
  const outputSymbol = isSupply ? collateral.symbol : (currentAsset?.symbol ?? "");

  const { data: balanceData, isLoading: isBalanceLoading } = useTokenBalance({
    address: account,
    token: isSupply ? asset : collateral.address,
  });
  useRecheckAmount({ getValues, trigger }, balanceData?.value);

  const parsedAmount = safeParseUnits(amount, inputDecimals);

  const { data: toSharesData, isLoading: isLoadingShares } = useConvertToShares({
    asset,
    amount: isSupply ? parsedAmount : 0n,
  });
  const { data: toAssetsData, isLoading: isLoadingAssets } = useConvertToAssets({
    asset,
    amount: isSupply ? 0n : parsedAmount,
  });

  // Spark drained the Optimism PSM3 on 2026-11-23: its quotes stay normal, but a swap above what it
  // holds reverts. Block those and send the user to Sky's native bridge instead.
  const assetOut = isSupply ? collateral.address : asset;
  const outputDecimals = isSupply ? collateral.decimals : (currentAsset?.decimals ?? DECIMALS);
  const { data: availableOut } = usePsm3AvailableOut(assetOut);
  const quotedOut = parsedAmount > 0n ? (isSupply ? toSharesData : toAssetsData) : undefined;
  const psm3CanPay = canPsm3Pay(quotedOut, availableOut);
  const bridgeUrl = superbridgeSusdsUrl(isSupply ? "toOptimism" : "toEthereum");

  const receive = isSupply
    ? formatAmount(Number(formatUnits(toSharesData ?? 0n, collateral.decimals)))
    : formatAmount(Number(formatUnits(toAssetsData ?? 0n, currentAsset?.decimals ?? DECIMALS)));

  const supplyAsset = useSupplyAsset(() => setValue("amount", ""));
  const withdrawAsset = useWithdrawAsset(() => setValue("amount", ""));
  const mutation = isSupply ? supplyAsset : withdrawAsset;

  useEffect(() => {
    if (asset) localStorage.setItem(STORAGE_KEY, asset);
  }, [asset]);

  // The button's own stops. Enter submits without the button, so they are checked there as well.
  const isBlocked = mutation.isPending || psm3CanPay !== true;

  const onSubmit = ({ amount }: ConvertFormData) => {
    if (!currentAsset || isBlocked) return;
    if (isSupply) {
      return supplyAsset.mutate({
        account,
        amount: parseUnits(amount, currentAsset.decimals),
        convertAmount: ((toSharesData ?? 0n) * 99n) / 100n,
        asset,
        use7702: false,
      });
    }
    return withdrawAsset.mutate({
      account,
      amount: parseUnits(amount, collateral.decimals),
      asset,
      use7702: false,
      convertAmount: ((toAssetsData ?? 0n) * 99n) / 100n,
      convertToken: currentAsset.symbol,
    });
  };

  const { canLeave, leave } = useCanLeave(mutation.isPending, mutation.reset);
  const close = leave(onOpenChange);

  const maxValue = balanceData ? formatUnits(balanceData.value, balanceData.decimals) : undefined;
  const isQuoting = !!amount && (isLoadingShares || isLoadingAssets);

  return (
    <Dialog
      open={open}
      onOpenChange={close}
      title="Convert sUSDS"
      description="sUSDS is the collateral every market settles in, and it earns Sky savings yield while you hold it."
      size="sm"
      dismissible={canLeave}
      footer={
        <>
          <Button onClick={() => close(false)} disabled={!canLeave} fullWidth>
            Close
          </Button>
          <OptimismAction busy={mutation.isPending} error={mutation.error} form={formId}>
            <Button
              type="submit"
              form={formId}
              variant="primary"
              loading={mutation.isPending}
              disabled={isBlocked || !isValid}
              fullWidth
            >
              {isSupply ? "Buy sUSDS" : "Sell sUSDS"}
            </Button>
          </OptimismAction>
        </>
      }
    >
      <div className="space-y-4">
        <SegmentedControl
          segments={MODES}
          value={mode}
          onChange={(next) => {
            setMode(next);
            setValue("amount", "", { shouldValidate: false });
          }}
        />

        <Panel tone="info" title="Direct swaps on Optimism are limited">
          Spark withdrew the liquidity behind this swap on Nov 23, so only small amounts convert here.
          Larger amounts move sUSDS through Sky&apos;s native bridge with Ethereum.{" "}
          <a
            href={bridgeUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-primary underline underline-offset-2 hover:text-primary-hover"
          >
            {isSupply ? "Bridge sUSDS in from Ethereum" : "Bridge sUSDS out to Ethereum"}
          </a>
        </Panel>

        {mutation.isError && !isWalletStop(mutation.error) && (
          <ErrorPanel title="Conversion failed" error={mutation.error} onDismiss={mutation.reset} />
        )}

        <div className="space-y-1.5">
          <span className="block text-body font-medium text-ink">
            {isSupply ? "Pay with" : "Receive as"}
          </span>
          <Select
            className="w-full"
            placeholder="Select a token"
            options={assets.map((token) => ({ id: token.address, text: token.symbol }))}
            selectedId={asset}
            onChange={(id) => id && setValue("asset", id as Address, { shouldValidate: true })}
          />
        </div>

        <form id={formId} onSubmit={handleSubmit(onSubmit)} noValidate>
          <AmountInput
            label="Amount"
            unit={inputSymbol}
            placeholder="0.00"
            disabled={mutation.isPending}
            balance={
              balanceData
                ? formatAmount(Number(formatUnits(balanceData.value, balanceData.decimals)))
                : undefined
            }
            balanceLoading={isBalanceLoading}
            onMax={maxValue ? () => setValue("amount", maxValue, { shouldValidate: true }) : undefined}
            error={errors.amount?.message}
            hint={
              amount && !isQuoting ? (
                <>
                  You receive{" "}
                  <span className="font-mono text-ink-2">
                    {receive} {outputSymbol}
                  </span>{" "}
                  at current rates.
                </>
              ) : isQuoting ? (
                "Checking the current rate…"
              ) : undefined
            }
            {...register("amount", {
              required: "Enter an amount.",
              validate: (value) => {
                const parsed = safeParseUnits(value, inputDecimals);
                if (parsed <= 0n) return "Enter an amount greater than zero.";
                if (parsed > (balanceData?.value ?? 0n)) {
                  const available = balanceData
                    ? formatAmount(Number(formatUnits(balanceData.value, balanceData.decimals)))
                    : "0.00";
                  return `That is more than your ${available} ${inputSymbol} balance.`;
                }
                return true;
              },
            })}
          />
        </form>

        {psm3CanPay === false && (
          <Panel tone="error" title="Not enough liquidity for a direct swap">
            The pool can pay at most{" "}
            <span className="font-mono">
              {formatAmount(Number(formatUnits(availableOut ?? 0n, outputDecimals)))} {outputSymbol}
            </span>{" "}
            right now.{" "}
            <a
              href={bridgeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-primary underline underline-offset-2 hover:text-primary-hover"
            >
              Bridge through the native bridge instead.
            </a>{" "}
            {isSupply ? (
              <>
                Get sUSDS on Ethereum first, for example on{" "}
                <a
                  href={SEER_TRADE_COLLATERAL_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-primary underline underline-offset-2 hover:text-primary-hover"
                >
                  Seer&apos;s Trade Collateral page
                </a>
                , then bridge it to Optimism; that usually takes minutes.
              </>
            ) : (
              "Leaving Optimism through the native bridge takes about 7 days."
            )}
          </Panel>
        )}
      </div>
    </Dialog>
  );
};
