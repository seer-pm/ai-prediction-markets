import { act, cleanup, render, screen } from "@testing-library/react";
import { Suspense, useState } from "react";
import { afterEach, expect, it } from "vitest";
import { view } from "./lazyViews";

afterEach(cleanup);

function Counter({ label }: { label: string }) {
  const [n, setN] = useState(0);
  return <button onClick={() => setN(n + 1)}>{`${label} ${n}`}</button>;
}
const page = (View: ReturnType<typeof view<typeof Counter>>, label: string) => (
  <Suspense fallback="Loading…">
    <View label={label} />
  </Suspense>
);

it("draws a view whose file is already here without a Loading… first", async () => {
  const View = view(async () => Counter);
  await View.preload();
  render(page(View, "runs"));
  expect(screen.queryByText("Loading…")).toBeNull();
  expect(screen.getByRole("button").textContent).toBe("runs 0");
});

it("keeps a view's state when its file is fetched again in the background", async () => {
  const View = view(async () => Counter);
  const { rerender } = render(page(View, "runs"));
  const button = await screen.findByRole("button");
  act(() => button.click());
  await act(() => View.preload());
  rerender(page(View, "trades"));
  expect(screen.getByRole("button").textContent).toBe("trades 1");
});
