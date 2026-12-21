import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { agentRequest, agentContest, SKILL_INSTALL } from "@/utils/agentContests";
import { RunAgentView } from "./RunAgentView";

const ZCASH = { id: "zcash-q4", label: "Zcash · Grants Round 2" };
const ROUND3 = { id: "round3", label: "Round 3 · Originality" };

const clipboard = (writeText: ((text: string) => Promise<void>) | undefined) =>
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: writeText && { writeText } });
const execCommand = (answer: () => boolean) => Object.defineProperty(document, "execCommand", { configurable: true, value: answer });

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-21T12:00:00Z") }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const show = (contest = ZCASH) => {
  const onPickContest = vi.fn();
  const onUpload = vi.fn();
  const { container } = render(<RunAgentView contest={contest} onPickContest={onPickContest} onUpload={onUpload} />);
  return { container, onPickContest, onUpload, text: () => container.textContent!.replace(/\s+/g, " ") };
};

it("copies exactly the command and the request on screen", async () => {
  const copied: string[] = [];
  clipboard(async (text) => void copied.push(text));
  const { container } = show();
  fireEvent.click(screen.getByRole("button", { name: "Copy the command" }));
  fireEvent.click(screen.getByRole("button", { name: "Copy the request" }));
  await waitFor(() => expect(copied).toHaveLength(2));
  expect(copied).toEqual([SKILL_INSTALL, agentRequest(agentContest("zcash-q4")!, ZCASH.label)]);
  expect([...container.querySelectorAll(".rn-copy-text")].map((el) => el.textContent)).toEqual(copied);
});

it.each([
  ["refused", async () => Promise.reject(new Error("NotAllowedError"))],
  ["missing", undefined],
])("a clipboard that is %s: the old way, then the text is left selected", async (_, writeText) => {
  clipboard(writeText);
  execCommand(() => true);
  show();
  fireEvent.click(screen.getByRole("button", { name: "Copy the command" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Copy the command" }).textContent).toBe("Copied"));
  execCommand(() => false);
  fireEvent.click(screen.getByRole("button", { name: "Copy the request" }));
  await screen.findByText(/did not allow the copy/);
  expect(window.getSelection()!.toString()).toBe(agentRequest(agentContest("zcash-q4")!, ZCASH.label));
});

it("warns about the money and the key, and opens no assistant", () => {
  const { container, text } = show();
  expect(text()).toMatch(/real money, and all of it can be lost/);
  expect(text()).toMatch(/Never paste a private key into a chat/);
  expect(text()).toMatch(/closes on 29 Dec 2026, 20:00 UTC/);
  for (const a of container.querySelectorAll("a")) expect(a.getAttribute("href")).toMatch(/^(\/|https:\/\/github\.com\/seer-pm\/ai-prediction-markets\/)/);
});

it("says plainly that Round 3 is not possible yet, with both ways on", () => {
  const { text, onPickContest, onUpload, container } = show(ROUND3);
  expect(text()).toMatch(/can't take part in Round 3 · Originality yet\. For now it works only for yes\/no contests, such as Zcash · Grants Round 2\./);
  expect(container.querySelector(".rn-copy")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Upload a CSV" }));
  expect(onUpload).toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /Use your agent in Zcash/ }));
  expect(onPickContest).toHaveBeenCalledWith("zcash-q4");
});

it("gives no instructions to join once the contest has closed", () => {
  vi.setSystemTime(new Date("2026-12-29T20:00:00Z"));
  const { container, text } = show();
  expect(container.querySelector(".rn-copy")).toBeNull();
  expect(text()).toMatch(/takes no new trades in Zcash · Grants Round 2 since 29 Dec 2026, 20:00 UTC/);
  cleanup();
  expect(show(ROUND3).text()).toMatch(/only for yes\/no contests\. You can still/);
});
