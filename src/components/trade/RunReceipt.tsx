import { TxLink } from "@/components/ui";
import { collateral } from "@/utils/constants";
import { formatCut } from "@/utils/susdsPool";
import { netMoves } from "@/utils/txReceipt";
import type { TransactionReceipt } from "viem";

const outcomes = (n: number) => `tokens of ${n} outcome${n === 1 ? "" : "s"}`;

/** What a run paid and received in all, from its own transactions, with a link to each. */
export function RunReceipt({ receipts }: { receipts: TransactionReceipt[] }) {
  // Every batch is a call to the trade wallet, so that is whose money moved
  const wallet = receipts[0].to;
  const moves = wallet ? netMoves(receipts, wallet) : new Map<string, bigint>();
  const susds = moves.get(collateral.address.toLowerCase()) ?? 0n;
  const others = [...moves].filter(([token]) => token !== collateral.address.toLowerCase());
  const side = (isIn: boolean) => {
    const money = isIn ? susds : -susds;
    const tokens = others.filter(([, amount]) => amount > 0n === isIn).length;
    return [
      money > 0n && `${formatCut(money, collateral.decimals)} ${collateral.symbol}`,
      tokens > 0 && outcomes(tokens),
    ]
      .filter(Boolean)
      .join(" and ");
  };
  const rows = [
    { label: "Paid", value: side(false) },
    { label: "Received", value: side(true) },
  ].filter(({ value }) => value);

  return (
    <dl className="space-y-1.5 border-t border-rule px-4 py-3 text-body">
      {rows.map(({ label, value }) => (
        <div key={label} className="flex items-baseline justify-between gap-3">
          <dt className="text-ink-3">{label}</dt>
          <dd className="text-right text-ink">{value}</dd>
        </div>
      ))}
      <div className="flex items-baseline justify-between gap-3">
        <dt className="shrink-0 text-ink-3">{receipts.length === 1 ? "Transaction" : "Transactions"}</dt>
        <dd className="flex flex-wrap justify-end gap-x-3 gap-y-1">
          {receipts.map(({ transactionHash }, i) => (
            <TxLink key={transactionHash} hash={transactionHash}>
              {receipts.length === 1 ? "View" : i + 1}
            </TxLink>
          ))}
        </dd>
      </div>
    </dl>
  );
}
