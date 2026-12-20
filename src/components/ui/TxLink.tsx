import { cn } from "@/utils/cn";
import { txUrl } from "@/utils/txReceipt";
import type { ReactNode } from "react";

export const TxLink = ({
  hash,
  children = "View transaction",
  className,
}: {
  hash: string;
  children?: ReactNode;
  className?: string;
}) => (
  <a
    href={txUrl(hash)}
    target="_blank"
    rel="noopener noreferrer"
    className={cn("font-semibold text-primary underline underline-offset-2 hover:text-primary-hover", className)}
  >
    {children}
  </a>
);
