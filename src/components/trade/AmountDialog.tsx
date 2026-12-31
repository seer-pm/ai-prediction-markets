import { OptimismAction } from "@/components/OptimismAction";
import { TxStatus } from "@/components/TxStatus";
import { againLabel } from "@/utils/againLabel";
import { AmountInput, Button, Dialog } from "@/components/ui";
import { useCanLeave } from "@/hooks/useCanLeave";
import { useRecheckAmount } from "@/hooks/useRecheckAmount";
import { formatAmount } from "@/utils/format";
import { useEffect, useId, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { formatUnits, parseUnits } from "viem";

export interface AmountDialogProps {
  /** The action whose requests it shows */
  of: "deposit" | "withdraw";
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  /** Balance the amount is validated against. */
  balance?: { value: bigint; decimals: number };
  balanceLoading?: boolean;
  /** Reading it failed, as opposed to still under way. */
  balanceUnreadable?: boolean;
  onReadBalance: () => unknown;
  /** Where the money is until it is sent: "in your wallet" */
  money: string;
  unit: string;
  submitLabel: string;
  errorTitle: string;
  isPending: boolean;
  isError: boolean;
  error: unknown;
  onReset: () => void;
  onSubmit: (amount: string) => void;
  /** Shown above the form — e.g. the "no sUSDS?" conversion link. */
  intro?: ReactNode;
  hint?: ReactNode;
}

interface FormValues {
  amount: string;
}

/**
 * Deposit and withdraw were the same 90 lines twice over, each with the
 * validation message rendered inside the submit button. One dialog now, with
 * errors under the field and a label that never changes.
 */
export function AmountDialog({
  of,
  open,
  onOpenChange,
  title,
  description,
  balance,
  balanceLoading = false,
  balanceUnreadable = false,
  onReadBalance,
  money,
  unit,
  submitLabel,
  errorTitle,
  isPending,
  isError,
  error,
  onReset,
  onSubmit,
  intro,
  hint,
}: AmountDialogProps) {
  const {
    register,
    handleSubmit,
    formState: { errors, isValid },
    reset,
    setValue,
    trigger,
    getValues,
  } = useForm<FormValues>({ mode: "onChange", defaultValues: { amount: "" } });

  const formId = useId();
  const { canLeave, leave } = useCanLeave(isPending, onReset);
  const close = leave(onOpenChange);

  useEffect(() => {
    if (!open) reset();
  }, [open, reset]);

  useRecheckAmount({ getValues, trigger }, balance?.value, balanceUnreadable);

  const max = balance ? formatUnits(balance.value, balance.decimals) : undefined;

  return (
    <Dialog
      open={open}
      onOpenChange={close}
      title={title}
      description={description}
      size="sm"
      dismissible={canLeave}
      status={<TxStatus of={of} busy={isPending} error={isError && error} title={errorTitle} money={money} onDismiss={onReset} />}
      footer={
        <>
          <Button onClick={() => close(false)} disabled={!canLeave} fullWidth>
            Cancel
          </Button>
          <OptimismAction busy={isPending} error={error} form={formId}>
            <Button
              type="submit"
              form={formId}
              variant="primary"
              loading={isPending}
              disabled={isPending || !isValid}
              fullWidth
            >
              {againLabel(submitLabel, isError && error)}
            </Button>
          </OptimismAction>
        </>
      }
    >
      <div className="space-y-4">
        {intro}

        <form
          id={formId}
          onSubmit={handleSubmit(({ amount }) => onSubmit(amount))}
          noValidate
        >
          <AmountInput
            label="Amount"
            unit={unit}
            placeholder="0.00"
            autoFocus
            disabled={isPending}
            balance={balance ? formatAmount(Number(formatUnits(balance.value, balance.decimals))) : undefined}
            balanceLoading={balanceLoading}
            onReadBalance={balanceUnreadable ? onReadBalance : undefined}
            onMax={max ? () => setValue("amount", max, { shouldValidate: true }) : undefined}
            error={errors.amount?.message}
            hint={hint}
            {...register("amount", {
              required: "Enter an amount.",
              validate: (value) => {
                let parsed: bigint;
                try {
                  parsed = parseUnits(value, balance?.decimals ?? 18);
                } catch {
                  return "Enter a valid number.";
                }
                if (parsed <= 0n) return "Enter an amount greater than zero.";
                if (!balance) {
                  return balanceUnreadable
                    ? "Your balance could not be read. Press Try again above."
                    : "Still reading your balance.";
                }
                if (parsed > balance.value) {
                  const available = formatAmount(Number(formatUnits(balance.value, balance.decimals)));
                  return `That is more than your ${available} ${unit} balance.`;
                }
                return true;
              },
            })}
          />
        </form>
      </div>
    </Dialog>
  );
}
