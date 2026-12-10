import { AppFooter } from "@seer-pm/ui-kit";

/**
 * The winner's footer from @seer-pm/ui-kit: the Seer apps (Deep marked current), Seer's link
 * columns and the legal row. The note is the winner's data-source line, with the Kleros credit and
 * links the old footer carried on the line under it (audit 2026-12-10, design 7).
 */
export default function Footer() {
  return (
    <AppFooter
      appId="deep"
      note={
        <>
          Numbers are live prices from Deep&apos;s markets and their pools on OP Mainnet, in sUSDS; dollar figures use
          the sUSDS rate.
          <span className="dp-foot-line">
            Secured by{" "}
            <a href="https://kleros.io/" target="_blank" rel="noopener noreferrer">
              Kleros ↗
            </a>{" "}
            ·{" "}
            <a href="https://t.me/kleros" target="_blank" rel="noopener noreferrer">
              Telegram ↗
            </a>{" "}
            ·{" "}
            <a href="https://x.com/kleros_io" target="_blank" rel="noopener noreferrer">
              X ↗
            </a>{" "}
            ·{" "}
            <a href="https://github.com/kleros" target="_blank" rel="noopener noreferrer">
              GitHub ↗
            </a>
          </span>
        </>
      }
    />
  );
}
