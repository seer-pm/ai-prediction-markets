/** The reader's own file goes along to the contest; the example rows are nobody's predictions */
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import raw from "./live/__fixtures__/deep-raw-2026-12-10.json";
import { buildDeepLive } from "./live/build";
import type { DeepRaw } from "./live/sources";

vi.hoisted(() => {
  window.matchMedia ??= ((query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) as unknown as MediaQueryList);
  Element.prototype.scrollIntoView ??= () => {};
});
const env = vi.hoisted(() => ({ data: null as unknown, error: null }));
vi.mock("./useDeepEnv", () => ({ useDeepEnvData: () => env }));
vi.mock("@/components/ReadinessRail", () => ({ ReadinessRail: () => null }));
vi.mock("./RunEndedView", () => ({ RunEndedView: () => null }));

import { DeepRunPage } from "./DeepRunPage";

afterEach(cleanup);

async function runPage() {
  env.data = buildDeepLive(raw as unknown as DeepRaw);
  const open = vi.fn();
  const { container } = render(<DeepRunPage active navigate={() => {}} onOpenContest={open} />);
  const press = (id: string) => container.querySelector<HTMLButtonElement>(id)!.click();
  await waitFor(() => expect(container.querySelectorAll("#rn-contest option").length).toBeGreaterThan(1));
  const contest = container.querySelector<HTMLSelectElement>("#rn-contest")!.value;
  return { container, open, press, contest, example: container.querySelector("#rn-example")!.textContent! };
}

it("hands the reader's file over, as it was read", async () => {
  const { container, open, press, contest, example } = await runPage();
  const input = container.querySelector<HTMLInputElement>("#rn-file")!;
  Object.defineProperty(input, "files", { value: [new File([example], "mine.csv")] });
  input.dispatchEvent(new Event("change", { bubbles: true }));
  await waitFor(() => expect(container.querySelector("#rn-result")!.textContent).toMatch(/mine\.csv/));
  press("#rn-to-3");
  press("#rn-go");
  expect(open).toHaveBeenCalledWith(contest, { run: true, file: { name: "mine.csv", text: example } });
  // Another file format is wanted there
  const select = container.querySelector<HTMLSelectElement>("#rn-contest")!;
  select.value = [...select.options].find((o) => o.value !== contest)!.value;
  select.dispatchEvent(new Event("change", { bubbles: true }));
  press("#rn-sample");
  press("#rn-to-3");
  press("#rn-go");
  expect(open).toHaveBeenLastCalledWith(select.value, { run: true, file: undefined });
});

it("hands nothing over for the example rows", async () => {
  const { open, press, contest } = await runPage();
  press("#rn-sample");
  press("#rn-to-3");
  press("#rn-go");
  expect(open).toHaveBeenCalledWith(contest, { run: true, file: undefined });
});
