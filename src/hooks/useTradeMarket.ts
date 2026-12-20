import { readMarket } from "@/lib/outcomeTrade/market";
import type { SeerRef } from "@/utils/seerLinks";
import { useQuery } from "@tanstack/react-query";

/** The market behind a row of a contest page, as the chain has it. `null` where the box cannot trade. */
export const useTradeMarket = (ref: SeerRef | undefined) =>
  useQuery({
    enabled: !!ref,
    queryKey: ["outcomeTrade", "market", ref?.chainId, ref?.id.toLowerCase(), ref?.outcome ?? 0],
    queryFn: () => readMarket(ref!),
    // Only whether it has settled can change
    staleTime: 5 * 60_000,
  });
