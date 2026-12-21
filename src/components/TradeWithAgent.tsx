import type { AnchorHTMLAttributes, ReactNode } from "react";
import { runAgentPath } from "@/utils/agentContests";

export const TRADE_WITH = "Trade with AI";

interface Props {
  Link: (props: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "onClick"> & { href: string; onClick?: () => void }) => ReactNode;
  /** The contest on screen, if any: the page opens on it when an agent can take part */
  contestId?: string | null;
  current: boolean;
  onClick?: () => void;
}

/** The header's one coloured button: the Run page, on its agent side. The sparkle is ours, no AI maker's mark. */
export function TradeWithAgent({ Link, contestId, current, onClick }: Props) {
  return (
    <Link
      href={runAgentPath(contestId)}
      className="dp-tw"
      title="Trade with your AI agent"
      aria-current={current ? "page" : undefined}
      onClick={onClick}
    >
      {TRADE_WITH}
      <svg className="dp-tw-icon" width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
        <path d="M6.5 2.5c.5 3.4 1.6 4.5 5 5-3.4.5-4.5 1.6-5 5-.5-3.4-1.6-4.5-5-5 3.4-.5 4.5-1.6 5-5Z" />
        <path d="M12.5 1c.25 1.7.8 2.25 2.5 2.5-1.7.25-2.25.8-2.5 2.5-.25-1.7-.8-2.25-2.5-2.5 1.7-.25 2.25-.8 2.5-2.5Z" />
      </svg>
    </Link>
  );
}
