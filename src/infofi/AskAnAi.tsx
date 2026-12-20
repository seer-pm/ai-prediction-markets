import { copyText } from "@/utils/copyText";
import { ASSISTANTS, assistantLink, contestPrompt, type Assistant, type PromptContest } from "@/utils/contestPrompt";
import { SITE } from "@/utils/shareMeta";
import { useMemo, useState } from "react";

/** The address the AI is sent to: this site, or the live one from a developer's own computer */
const origin = () => (/^(localhost|127\.)/.test(window.location.hostname) ? SITE : window.location.origin);

/**
 * Step 1 of the Run page, for someone without an agent: opens Claude or ChatGPT with this contest's
 * question in the box. They send it themselves, in their own account, and bring the answer back to
 * the paste box (PasteRows).
 *
 * The names are plain text on purpose: both companies ask for permission before their logo is used.
 *
 * Everything here is `data-always`: deep.js switches the other buttons of its panels on and off.
 */
export function AskAnAi({ contest }: { contest: PromptContest }) {
  const [copied, setCopied] = useState<{ for: string; ok: boolean; assistant?: string } | null>(null);
  const question = useMemo(() => contestPrompt(contest), [contest]);
  const links = useMemo(() => ASSISTANTS.map((a) => ({ a, ...assistantLink(a, contest, origin()) })), [contest]);
  const tooLong = links.filter((l) => !l.whole).map((l) => l.a.name);
  const said = copied?.for === contest.id ? copied : null;

  const copy = async (assistant?: Assistant) => {
    const ok = await copyText(question);
    setCopied({ for: contest.id, ok, assistant: assistant?.name });
  };

  return (
    <div className="rn-ask">
      <p className="rn-ask-h" id="rn-ask-h">
        No agent yet? Get predictions from
      </p>
      <div className="rn-ask-acts" role="group" aria-labelledby="rn-ask-h">
        {links.map(({ a, href, whole }) => (
          <a
            key={a.id}
            className="ef-btn ef-btn--secondary ef-btn--pill ef-btn--sm"
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            data-always
            aria-label={`${a.name}, opens in a new tab`}
            onClick={whole ? undefined : () => void copy(a)}
          >
            {a.name} <span aria-hidden="true">↗</span>
          </a>
        ))}
        <button type="button" className="ef-btn ef-btn--neutral ef-btn--pill ef-btn--sm" data-always onClick={() => void copy()}>
          Copy the prompt
        </button>
      </div>
      <p className="rn-sub">
        It opens in your own account with the question filled in. Press send there, then paste the answer below.
      </p>
      {tooLong.length > 0 && (
        <p className="rn-sub">
          This contest is too long for a link to {tooLong.join(" or ")}, so it is sent a page with all{" "}
          {contest.rows.length.toLocaleString("en-US")} rows to read. The full question is also copied when you click: paste it
          there if the page can&apos;t be opened.
        </p>
      )}
      <p className="rn-sub">
        <b>AI numbers can be wrong. Check them in the preview before you run.</b>
      </p>
      <p className="rn-ask-said" role="status">
        {said?.ok && (said.assistant ? `The full question is copied too, in case ${said.assistant} can't open the page.` : "Copied. Paste it into any AI.")}
      </p>
      {said && !said.ok && (
        <label className="ef-field rn-ask-manual">
          <span className="ef-field-label">Your browser did not allow copying. Copy it from here:</span>
          <textarea className="ef-input rn-text" readOnly value={question} rows={6} onFocus={(e) => e.currentTarget.select()} />
        </label>
      )}
    </div>
  );
}
