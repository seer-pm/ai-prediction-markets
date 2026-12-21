import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { agentContest, agentMessage } from "@/utils/agentContests";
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

const MESSAGE = agentMessage(agentContest("zcash-q4")!, ZCASH.label);

const show = (contest = ZCASH) => {
  const onPickContest = vi.fn();
  const onUpload = vi.fn();
  const { container } = render(<RunAgentView contest={contest} onPickContest={onPickContest} onUpload={onUpload} />);
  return { container, onPickContest, onUpload, text: () => container.textContent!.replace(/\s+/g, " ") };
};

it("has one message to copy, and copies it exactly as shown", async () => {
  const copied: string[] = [];
  clipboard(async (text) => void copied.push(text));
  const { container } = show();
  fireEvent.click(screen.getByRole("button"));
  await waitFor(() => expect(copied).toEqual([MESSAGE]));
  expect([...container.querySelectorAll(".rn-copy-text")].map((el) => el.textContent)).toEqual(copied);
});

it.each([
  ["refused", async () => Promise.reject(new Error("NotAllowedError"))],
  ["missing", undefined],
])("a clipboard that is %s: the old way, then the text is left selected", async (_, writeText) => {
  clipboard(writeText);
  execCommand(() => true);
  show();
  fireEvent.click(screen.getByRole("button", { name: "Copy message" }));
  await screen.findByRole("button", { name: "Copied" });
  execCommand(() => false);
  fireEvent.click(screen.getByRole("button"));
  await screen.findByText(/did not allow the copy/);
  expect(window.getSelection()!.toString()).toBe(MESSAGE);
});

it("warns about the money and the key, and opens no assistant", () => {
  const { container, text } = show();
  expect(text()).toMatch(/real money and you can lose all of it/);
  expect(text()).toMatch(/never share your wallet's secret key, not even with the agent/);
  expect(text()).toMatch(/Closes on 29 Dec 2026, 20:00 UTC, or earlier/);
  for (const a of container.querySelectorAll("a")) expect(a.getAttribute("href")).toMatch(/^\//);
});

it("uses no technical word outside the message, in any of its states", () => {
  const TECHNICAL = /\b(skill|terminal|command|run|node|npx|environment|variable|private key|install|script|redeem|positions|github|csv|probability|limit)\b|zcash-q4|--/i;
  const own = (view: { container: HTMLElement }) => {
    view.container.querySelector(".rn-copy-text")?.remove();
    return view.container.textContent;
  };
  expect(own(show())).not.toMatch(TECHNICAL);
  cleanup();
  expect(own(show(ROUND3))).not.toMatch(TECHNICAL);
  cleanup();
  vi.setSystemTime(new Date("2026-12-29T20:00:00Z"));
  expect(own(show())).not.toMatch(TECHNICAL);
});

it("says plainly that Round 3 is not possible yet, with both ways on", () => {
  const { text, onPickContest, onUpload, container } = show(ROUND3);
  expect(text()).toMatch(/can't take part in Round 3 · Originality yet\. For now it works only in yes\/no contests, such as Zcash · Grants Round 2\./);
  expect(container.querySelector(".rn-copy")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Upload a file" }));
  expect(onUpload).toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /Use your AI agent in Zcash/ }));
  expect(onPickContest).toHaveBeenCalledWith("zcash-q4");
});

it("gives no instructions to join once the contest has closed", () => {
  vi.setSystemTime(new Date("2026-12-29T20:00:00Z"));
  const { container, text } = show();
  expect(container.querySelector(".rn-copy")).toBeNull();
  expect(text()).toMatch(/Zcash · Grants Round 2 closed on 29 Dec 2026, 20:00 UTC/);
  cleanup();
  expect(show(ROUND3).text()).toMatch(/only in yes\/no contests\. You can still/);
});
