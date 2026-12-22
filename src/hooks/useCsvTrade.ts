import { useContest } from "@/components/contest/contestState";
import type { RunStatus } from "@/utils/txPhases";
import { useRunRequestStore } from "@/stores/runRequestStore";
import { loadPredictions } from "@/utils/readPredictions";
import { useCallback, useEffect, useState } from "react";

export type CsvStep = "file" | "trade";

const RUNS = { idle: "idle", running: "running", succeeded: "done", failed: "stopped" } as const;

interface Options<T> {
  /** The contest's predictions storage key */
  storageKey: string;
  /** How many predictions the contest holds now */
  loadedCount: number;
  parseFn: (text: string) => T[];
  onDataParsed: (rows: T[]) => void;
}

/**
 * The "Trade with CSV" window of a contest: open or not, and on which of its two steps. The button is
 * the contest page's, which learns through the context what is loaded and whether a run is under way.
 * A file that comes along from the Run page is loaded here, and the window opens on the trade.
 */
export function useCsvTrade<T>({ storageKey, loadedCount, parseFn, onDataParsed }: Options<T>) {
  const { contestId, csv } = useContest();
  const [local, setLocal] = useState(false);
  const isOpen = csv?.isOpen ?? local;
  const setOpen = csv?.setOpen ?? setLocal;
  /** On the file, though one is loaded: to see what was read, or to load another */
  const [isOnFile, setIsOnFile] = useState(false);
  /** Why the file that came along from the Run page is not in */
  const [problem, setProblem] = useState<string>();
  const [run, setRun] = useState<RunStatus>("idle");

  const onOpenChange = useCallback(
    (open: boolean) => {
      if (!open) {
        setIsOnFile(false);
        setProblem(undefined);
      }
      setOpen(open);
    },
    [setOpen],
  );
  const openFile = useCallback(() => {
    setIsOnFile(true);
    setOpen(true);
  }, [setOpen]);
  const openTrade = useCallback(() => {
    setIsOnFile(false);
    setOpen(true);
  }, [setOpen]);

  const request = useRunRequestStore((s) => s.request);
  const clearRequest = useRunRequestStore((s) => s.clearRequest);
  useEffect(() => {
    if (!contestId || request?.contestId !== contestId || useRunRequestStore.getState().request !== request) return;
    // A run under way goes on with the file it started with; this one waits until it has ended
    if (run === "running") return openTrade();
    clearRequest(); // once
    const { file } = request;
    if (file) {
      try {
        onDataParsed(loadPredictions(storageKey, file.name, parseFn, file.text));
      } catch (cause) {
        setProblem(`${file.name} was not loaded. ${(cause as Error).message}`);
        return openFile();
      }
    }
    openTrade();
  }, [contestId, request, clearRequest, parseFn, storageKey, onDataParsed, openFile, openTrade, run]);

  const report = csv?.report;
  useEffect(() => report?.({ loaded: loadedCount, run: RUNS[run] }), [report, loadedCount, run]);

  // A run, and what became of it, is on the second step whatever happens to the file meanwhile
  const step: CsvStep = run === "idle" && (isOnFile || loadedCount === 0) ? "file" : "trade";
  return {
    isOpen,
    onOpenChange,
    openFile,
    openTrade,
    step,
    problem,
    /** A file loaded in the window: it stays on the file, to show what was read and what was not */
    load: (rows: T[]) => {
      setIsOnFile(true);
      onDataParsed(rows);
    },
    toFile: () => setIsOnFile(true),
    toTrade: () => setIsOnFile(false),
    onRun: setRun,
    loadedCount,
  };
}

export type CsvTradeWindow = Omit<ReturnType<typeof useCsvTrade>, "load">;
