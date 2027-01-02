import { config } from "@/config/wagmi";
import { readMarketResult } from "@/lib/outcomeTrade/result";
import type { SeerRef } from "@/utils/seerLinks";
import { useQuery } from "@tanstack/react-query";

/**
 * What a market paid out to one of its outcomes, as the chain has it: a share of 1, "invalid", or null
 * while it has not paid out.
 */
export const useMarketResult = (ref: SeerRef | undefined) =>
  useQuery({
    enabled: !!ref,
    queryKey: ["outcomeTrade", "result", ref?.chainId, ref?.id.toLowerCase(), ref?.outcome ?? 0],
    queryFn: () => readMarketResult(config, ref!),
    staleTime: 5 * 60_000,
  });
