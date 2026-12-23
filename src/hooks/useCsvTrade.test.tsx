/** A contest's "Trade with CSV" window: what opens it, on which step, and what the page's button is told */
import { act, cleanup, render } from "@testing-library/react";
import { StrictMode, useMemo, useState } from "react";
import { afterEach, expect, it } from "vitest";
import { ContestContext, type CsvTradeState } from "@/components/contest/contestState";
import { useRunRequestStore } from "@/stores/runRequestStore";
import type { ZcashRow } from "@/types";
import { parseZcashCSV } from "@/utils/csvParser";
import { blankRowsOf, loadedFileName } from "@/utils/readPredictions";
import { useCsvTrade, type CsvTradeWindow } from "./useCsvTrade";

const windows: Record<string, CsvTradeWindow & { load: (rows: ZcashRow[]) => void }> = {};
const told: Record<string, CsvTradeState> = {};
const loaded: Record<string, unknown[]> = {};
const parse = (text: string) => parseZcashCSV(text, "zcash");

function Panel({ id, before }: { id: string; before: number }) {
  const [rows, setRows] = useState<unknown[]>(() => Array(before).fill({}));
  loaded[id] = rows;
  windows[id] = useCsvTrade({ storageKey: id, loadedCount: rows.length, parseFn: parse, onDataParsed: setRows });
  return null;
}
function Page({ id = "zcash-q4", before = 0 }: { id?: string; before?: number }) {
  const [isOpen, setOpen] = useState(false);
  const csv = useMemo(() => ({ isOpen, setOpen, report: (state: CsvTradeState) => void (told[id] = state) }), [isOpen, id]);
  return (
    <ContestContext.Provider value={{ finished: false, contestId: id, csv }}>
      <Panel id={id} before={before} />
    </ContestContext.Provider>
  );
}
const run = (text?: string) =>
  act(() => useRunRequestStore.getState().requestRun("zcash-q4", text === undefined ? undefined : { name: "mine.csv", text }));
const TWO = "project,probability\nZcash Grants Hub,0.4\nShieldedScan,0.7\n";
const q4 = () => windows["zcash-q4"];

afterEach(() => {
  cleanup();
  localStorage.clear();
  useRunRequestStore.getState().clearRequest();
});

it("loads the file that came along from the Run page, once, and opens on the trade", () => {
  run(TWO);
  render(<StrictMode><Page id="other" /><Page /></StrictMode>);
  expect([q4().isOpen, q4().step, loaded["zcash-q4"].length]).toEqual([true, "trade", 2]);
  expect([windows.other.isOpen, loaded.other.length]).toEqual([false, 0]);
  expect(loadedFileName("zcash-q4")).toBe("mine.csv");
  expect(told["zcash-q4"]).toEqual({ loaded: 2, run: "idle" });
  expect(useRunRequestStore.getState().request).toBeNull();
});

it("asks for a file, with the reason, when the one that came along can't be read, and keeps what was loaded", () => {
  run("wrong,columns,here\n1,2,3\n");
  render(<Page before={3} />);
  expect([q4().isOpen, q4().step, loaded["zcash-q4"].length]).toEqual([true, "file", 3]);
  expect(q4().problem).toMatch(/^mine\.csv was not loaded\. ./);
});

it("opens on the file when there is none, and on the trade when one is loaded", () => {
  run();
  render(<Page />);
  expect([q4().isOpen, q4().step]).toEqual([true, "file"]);
  cleanup();
  run();
  render(<Page before={3} />);
  expect([q4().isOpen, q4().step]).toEqual([true, "trade"]);
});

it("keeps the file when the window is closed, and opens on the trade the next time", () => {
  render(<Page before={3} />);
  act(() => q4().openFile());
  expect(q4().step).toBe("file");
  act(() => q4().onOpenChange(false));
  expect([q4().isOpen, loaded["zcash-q4"].length]).toEqual([false, 3]);
  act(() => q4().openTrade());
  expect([q4().isOpen, q4().step]).toEqual([true, "trade"]);
});

it("stays on a file loaded in the window, the first one too, until the reader goes on", () => {
  render(<Page />);
  act(() => q4().openTrade());
  act(() => q4().load(parse(TWO)));
  expect([q4().step, q4().loadedCount]).toEqual(["file", 2]);
  act(() => q4().toTrade());
  expect(q4().step).toBe("trade");
});

it("tells the page of a run, shows that whatever happens to the file, and holds a new file until it has ended", () => {
  render(<Page before={3} />);
  act(() => q4().onRun("running"));
  act(() => q4().onOpenChange(false));
  expect(told["zcash-q4"].run).toBe("running");
  run(TWO);
  expect([q4().isOpen, q4().step, loaded["zcash-q4"].length]).toEqual([true, "trade", 3]);
  act(() => q4().toFile()); // the run stays in view
  expect(q4().step).toBe("trade");
  act(() => q4().toTrade());
  act(() => q4().onRun("succeeded"));
  expect(told["zcash-q4"]).toEqual({ loaded: 2, run: "done" });
  act(() => q4().onRun("failed"));
  expect(told["zcash-q4"].run).toBe("stopped");
});

it("counts the rows without a number, which a parser passes over", () => {
  run('project,probability\nZcash Grants Hub,0.4\nShieldedScan,\n\n');
  render(<Page />);
  expect([loaded["zcash-q4"].length, blankRowsOf("zcash-q4")]).toEqual([1, 1]);
});
