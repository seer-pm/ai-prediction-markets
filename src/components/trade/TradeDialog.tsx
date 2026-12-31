import { OptimismAction } from "@/components/OptimismAction";
import { TxStatus } from "@/components/TxStatus";
import { againLabel } from "@/utils/againLabel";
import { Button, Dialog, Panel, TxLink } from "@/components/ui";
import { useCanLeave } from "@/hooks/useCanLeave";
import { isOver } from "@/lib/outcomeTrade/send";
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
  /** Where the money is until it is sent */
  money?: string;
  canSend: boolean;
  onSend: () => void;
  onClose: () => void;
  /** Once it went through: what happened, in the place of everything else */
  done?: { title: string; hash: string; figures?: ReactNode; note?: string };
  children: ReactNode;
}

/** The last look before the wallet asks, for anything the trade wallet does with one outcome */
export function TradeDialog({
  title, about, verb, leaveLabel = "Cancel", action, errorTitle, money = "in your trade wallet", canSend, onSend, onClose, done, children,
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
      status={
        <TxStatus
          of="trade"
          busy={action.isPending}
          error={action.isError && action.error}
          title={errorTitle}
          money={money}
          onDismiss={over ? undefined : action.reset}
        />
      }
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
                {againLabel(verb, action.error)}
              </Button>
            </OptimismAction>
          )}
        </>
      }
    >
      <div className="space-y-4">
        {done && (
          <Panel tone="success" title={done.title}>
            <div className="space-y-1.5">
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
