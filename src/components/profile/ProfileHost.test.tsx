import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("./ProfileDialog", () => {
  throw new TypeError("Failed to fetch dynamically imported module");
});

import { ProfileHost } from "./ProfileHost";

afterEach(cleanup);

it("a profile file that cannot be had leaves the page alone, and says so once Profile is pressed", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const page = (open: boolean) => (
    <>
      <p>The rest of the page</p>
      <ProfileHost open={open} onOpenChange={() => {}} account="0x00000000000000000000000000000000000000a1" />
    </>
  );
  const { rerender } = render(page(false));
  await vi.waitFor(() => expect(error).toHaveBeenCalled()); // the file has failed
  expect(screen.getByText("The rest of the page")).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();
  rerender(page(true));
  expect(screen.getByRole("dialog").textContent).toMatch(/Your profile could not be loaded/);
  expect(screen.getByRole("button", { name: "Reload the page" })).toBeTruthy();
});
