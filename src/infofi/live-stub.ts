// TEMPORARY until src/infofi/live lands: same API, no data.
export type DeepLive = { D: { deep: any }; DT: any; juror: any | null; readAt: string };
export function useDeepData(_opts?: { enabled?: boolean }): { data: DeepLive | undefined; error: unknown } {
  return { data: undefined, error: null };
}
