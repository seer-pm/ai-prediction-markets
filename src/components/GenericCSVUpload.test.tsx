/** What the Run page's "Run it in the contest" does once the contest is on screen */
import { cleanup, render, screen } from "@testing-library/react";
import { StrictMode, useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useRunRequestStore } from "@/stores/runRequestStore";
import { parseZcashCSV } from "@/utils/csvParser";
import { ContestContext } from "./contest/contestState";
import { GenericCSVUpload } from "./GenericCSVUpload";

const FORMAT = { headers: "project,probability", exampleRows: [], description: "", valueColumn: "probability" };
const SAMPLE = { columns: [], dataMapper: () => ({}), sampleData: [], filename: "" };
const showCard = vi.fn();

function Tab({ id = "zcash-q4", before = 0 }: { id?: string; before?: number }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<unknown[]>(Array(before).fill({}));
  return (
    <ContestContext.Provider value={{ finished: false, contestId: id, showCard }}>
      <p>
        {id} has {rows.length} rows
      </p>
      <GenericCSVUpload
        open={open}
        onOpenChange={setOpen}
        onDataParsed={setRows}
        parseFn={(text) => parseZcashCSV(text, "zcash")}
        formatInfo={FORMAT}
        sampleConfig={SAMPLE}
        storageKey={id}
        loadedCount={rows.length}
      />
    </ContestContext.Provider>
  );
}

const run = (text?: string) =>
  useRunRequestStore.getState().requestRun("zcash-q4", text === undefined ? undefined : { name: "mine.csv", text });
const dialog = () => screen.queryByRole("dialog");

beforeEach(() => {
  window.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;
  showCard.mockReset();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  useRunRequestStore.getState().clearRequest();
});

it("loads the file that came along, shows the trade card and opens no window", () => {
  run("project,probability\nZcash Grants Hub,0.4\nShieldedScan,0.7\n");
  render(<StrictMode><Tab id="other" /><Tab /></StrictMode>);
  expect(screen.getByText("zcash-q4 has 2 rows")).toBeTruthy();
  expect(screen.getByText("other has 0 rows")).toBeTruthy();
  expect(dialog()).toBeNull();
  expect(showCard).toHaveBeenCalledTimes(1);
  expect(localStorage.getItem("zcash-q4-file")).toBe('"mine.csv"');
  expect(useRunRequestStore.getState().request).toBeNull(); // never a second time
});

it("asks for a file, with the reason, when the one that came along can't be read, and keeps what was loaded", () => {
  run("wrong,columns,here\n1,2,3\n");
  render(<Tab before={3} />);
  expect(dialog()?.textContent).toMatch(/mine\.csv was not loaded\. ./);
  expect(screen.getByText("zcash-q4 has 3 rows")).toBeTruthy();
  expect(showCard).not.toHaveBeenCalled();
});

it("asks for a file as before when there is none, and not when predictions are loaded already", () => {
  run();
  render(<Tab />);
  expect(dialog()?.textContent).toMatch(/Drop your predictions CSV here/);
  cleanup();
  run();
  render(<Tab before={3} />);
  expect(dialog()).toBeNull();
  expect(showCard).toHaveBeenCalledTimes(1);
});
