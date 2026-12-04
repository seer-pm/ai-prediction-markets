import { AppIcon, SeerLogo } from "@/components/brand/Brand";
import { SEER_APPS } from "@/components/brand/seerApps";
import { GithubIcon, SecuredByKleros, TelegramIcon, TwitterIcon } from "@/lib/icons";
import { cn } from "@/utils/cn";

const COLUMNS: Array<{ title: string; links: Array<{ label: string; href: string }> }> = [
  {
    title: "Seer app",
    links: [
      { label: "Markets", href: "https://app.seer.pm" },
      { label: "Create a market", href: "https://app.seer.pm/create-market" },
      { label: "Portfolio", href: "https://app.seer.pm/portfolio" },
    ],
  },
  {
    title: "Build",
    links: [
      { label: "API", href: "https://docs.seer.pm/developers/api" },
      { label: "llms.txt", href: "https://docs.seer.pm/llms.txt" },
      { label: "SDK", href: "https://www.npmjs.com/package/@seer-pm/sdk" },
      { label: "Docs", href: "https://docs.seer.pm" },
      { label: "GitHub", href: "https://github.com/seer-pm" },
    ],
  },
  {
    title: "Community",
    links: [
      { label: "Telegram", href: "https://t.me/Seerpredictionmarket" },
      { label: "Discord", href: "https://discord.com/invite/rBEB4MYQwV" },
      { label: "X", href: "https://x.com/seer_pm" },
    ],
  },
];

const KLEROS_SOCIALS = [
  { href: "https://t.me/kleros", label: "Kleros on Telegram", Icon: TelegramIcon },
  { href: "https://x.com/kleros_io", label: "Kleros on X", Icon: TwitterIcon },
  { href: "https://github.com/kleros", label: "Kleros on GitHub", Icon: GithubIcon },
];

/**
 * InfoFi's footer: the Seer apps switcher (this app marked current), Seer's link columns, and a
 * legal row that keeps the Kleros credit and links the old footer carried.
 */
export default function Footer() {
  return (
    <footer className="mx-auto mt-auto w-full max-w-[1280px] px-4 pt-6 pb-10 sm:px-6">
      <div className="border-t border-rule pt-8">
        <h2 className="text-body font-medium tracking-normal">Seer apps</h2>
        <ul className="mt-3 flex flex-wrap gap-2">
          {SEER_APPS.map((app) => {
            const current = app.id === "deep";
            return (
              <li key={app.id}>
                <a
                  href={app.href}
                  aria-current={current ? "page" : undefined}
                  className={cn(
                    "flex min-h-12 items-center gap-2.5 rounded-lg px-3 py-1.5 transition-colors",
                    current
                      ? "bg-primary-bg text-ink shadow-[inset_0_0_0_1.5px_var(--violet)]"
                      : "bg-sunken text-ink-2 hover:bg-raised hover:text-ink",
                  )}
                >
                  <AppIcon id={app.id} className="shrink-0 text-ink-3" />
                  <span className="flex flex-col leading-tight">
                    <b className="text-body font-medium text-ink">{app.name}</b>
                    <small className="text-label text-ink-3">{app.blurb}</small>
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="mt-8 grid gap-8 border-t border-rule pt-8 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr]">
        <div className="max-w-sm">
          <a href="https://seer.pm" aria-label="Seer home" className="inline-flex text-ink">
            <SeerLogo height={24} />
          </a>
          <p className="mt-3 text-body text-ink-3">
            Prediction markets on Gnosis, OP Mainnet, Base and Ethereum. Answers come from
            Reality.eth. Kleros arbitrates disputes.
          </p>
        </div>
        {COLUMNS.map((column) => (
          <nav key={column.title} aria-label={column.title}>
            <h2 className="text-data font-medium tracking-normal">{column.title}</h2>
            <ul className="mt-2 grid gap-0.5">
              {column.links.map((link) => (
                <li key={link.label}>
                  <a
                    href={link.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-9 items-center text-body text-ink-3 transition-colors hover:text-ink hover:underline"
                  >
                    {link.label} <span aria-hidden className="ml-1 text-label">↗</span>
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>

      <div className="mt-8 flex flex-col items-start justify-between gap-4 text-label text-ink-3 sm:flex-row sm:items-center">
        <p>Design: InfoFi, winner of the Seer Rebrand Contest, built on the Electric Foundation kit.</p>
        <div className="flex items-center gap-4">
          <a
            href="https://kleros.io/"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Secured by Kleros"
            className="text-ink-3 transition-opacity hover:opacity-70"
          >
            <SecuredByKleros />
          </a>
          {KLEROS_SOCIALS.map(({ href, label, Icon }) => (
            <a
              key={label}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={label}
              className="text-ink-3 transition-opacity hover:opacity-70"
            >
              <Icon />
            </a>
          ))}
        </div>
      </div>
    </footer>
  );
}
