import { OptimismAction } from "@/components/OptimismAction";
import { Button, Dialog, ErrorPanel, Panel, TxLink } from "@/components/ui";
import { useCanLeave } from "@/hooks/useCanLeave";
import { isOver } from "@/lib/outcomeTrade/send";
import { isWalletStop } from "@/utils/walletGuard";
import type { ReactNode } from "react";

interface Props {
  title: string;
  /** The outcome it is about */
  about: string;
  /** On the button */
  verb: string;
  leaveLabel?: string;
  action: { isPending: boolean; isSuccess: boolean; isError: boolean; error: Error | null; reset: () => void };
  errorTitle: string;
  canSend: boolean;
  onSend: () => void;
  onClose: () => void;
  /** Once it went through: what happened, in the place of everything else */
  done?: { title: string; hash: string; figures?: ReactNode; note?: string };
  children: ReactNode;
}

/** The last look before the wallet asks, for anything the trade wallet does with one outcome */
export function TradeDialog({
  title, about, verb, leaveLabel = "Cancel", action, errorTitle, canSend, onSend, onClose, done, children,
}: Props) {
  const { canLeave, leave } = useCanLeave(action.isPending, action.reset);
  const over = isOver(action);
  const close = leave((open) => {
    if (!open) onClose();
  });
  return (
    <Dialog
      open
      onOpenChange={close}
      title={title}
      description={about}
      size="sm"
      dismissible={canLeave}
      footer={
        <>
          <Button onClick={() => close(false)} disabled={!canLeave} fullWidth>
            {over ? "Close" : leaveLabel}
          </Button>
          {!over && (
            <OptimismAction busy={action.isPending} error={action.error}>
              <Button
                variant="primary"
                loading={action.isPending}
                disabled={action.isPending || !canSend}
                onClick={() => {
                  if (!action.isPending && canSend) onSend();
                }}
                fullWidth
              >
                {verb}
              </Button>
            </OptimismAction>
          )}
        </>
      }
    >
      <div className="space-y-4">
        {action.isError && !isWalletStop(action.error) && (
          <ErrorPanel title={errorTitle} error={action.error} onDismiss={over ? undefined : action.reset} />
        )}
        {done && (
          <Panel tone="success" title={done.title}>
            <div role="status" className="space-y-1.5">
              {done.figures && <dl className="space-y-1">{done.figures}</dl>}
              {done.note && <p>{done.note}</p>}
              <p>
                <TxLink hash={done.hash} />
              </p>
            </div>
          </Panel>
        )}
        {!over && children}
      </div>
    </Dialog>
  );
}
