import type { Outcome } from "@/lib/outcomeTrade/market";
import { formatWeight } from "@/utils/format";
import type { KeyboardEvent } from "react";

interface Props {
  outcomes: Outcome[];
  value: number;
  onChange: (index: number) => void;
  /** By the outcome's place in its market; one that isn't there has no price to show */
  prices?: Record<number, number>;
}

const STEPS: Record<string, number> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

/** The outcomes of one market with their prices, one of them picked */
export function OutcomePicker({ outcomes, value, onChange, prices }: Props) {
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = STEPS[event.key];
    if (!step) return;
    event.preventDefault();
    const at = outcomes.findIndex(({ index }) => index === value);
    const next = (at + step + outcomes.length) % outcomes.length;
    onChange(outcomes[next].index);
    (event.currentTarget.children[next] as HTMLElement).focus();
  };
  return (
    <div role="radiogroup" aria-label="Outcome" className="dp-one-outs" onKeyDown={move}>
      {outcomes.map(({ index, name }) => (
        <button
          key={index}
          type="button"
          role="radio"
          aria-label={name}
          aria-checked={index === value}
          tabIndex={index === value ? 0 : -1}
          className="if-trade-o"
          onClick={() => onChange(index)}
        >
          <span className="if-trade-oname">{name}</span>
          {prices?.[index] !== undefined && <span className="if-trade-onum">{formatWeight(prices[index])}</span>}
        </button>
      ))}
    </div>
  );
}
