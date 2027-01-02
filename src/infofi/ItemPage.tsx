import { LoadFailed, LoadingNote } from "@/components/LoadingNote";
import { ReadinessRail } from "@/components/ReadinessRail";
import { CardWallet } from "@/components/trade/CardWallet";
import { LimitOrders } from "@/components/trade/LimitOrders";
import { OutcomeTrade } from "@/components/trade/OutcomeTrade";
import { Unread, Wait } from "@/components/ui";
import { useMarketResult } from "@/hooks/useMarketResult";
import { useTradeMarket } from "@/hooks/useTradeMarket";
import { hasItemPage, loadItem } from "@/items/content";
import { dollars, ITEM_CONTESTS, itemKind, type ItemContest } from "@/items/contests";
import type { ItemKind } from "@/items/kinds";
import { itemPath, itemSlug } from "@/items/slug";
import type { Claim, ItemContent, SourceId } from "@/items/types";
import { agentContest } from "@/utils/agentContests";
import { collateral } from "@/utils/constants";
import { DEEP_CONTESTS, type Contest } from "@/utils/contests";
import { retryFailedReads } from "@/utils/retryReads";
import { areOwnMarkets, seerMarketUrl } from "@/utils/seerLinks";
import { SITE } from "@/utils/shareMeta";
import { contestPath } from "@/utils/views";
import { useQuery } from "@tanstack/react-query";
import { Fragment, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { rankingRows, type RankingRow } from "./deepRuntime";
import { useDeepEnvData } from "./useDeepEnv";

interface Props {
  contestId: string | null;
  slug: string | null;
  active: boolean;
  navigate: (path: string, options?: { replace?: boolean }) => void;
}

/**
 * One item of a contest in words: a proposal, a repository. What it says comes from the item's file
 * (`content/<contest>/<item>.json`, src/items), what it is worth and where the contest stands from the
 * same live data as the contest page.
 */
export function ItemPage({ contestId, slug, active, navigate }: Props) {
  const exists = hasItemPage(contestId, slug);
  useEffect(() => {
    if (active && contestId && !exists) navigate(contestPath(contestId), { replace: true });
  }, [active, contestId, exists, navigate]);
  if (!active || !contestId || !slug || !exists) return null;
  return <Item key={itemPath(contestId, slug)} contestId={contestId} slug={slug} />;
}

/** When voting ends on a contest that is still open, and whether that moment has passed */
function useVote(contestId: string, finished: boolean) {
  const closes = agentContest(contestId)?.closes;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (finished || !closes) return;
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [finished, closes]);
  return { closes, isOpen: !finished && (!closes || now < Date.parse(closes)) };
}

const utc = (iso: string) =>
  `${new Date(iso).toLocaleString("en-GB", { timeZone: "UTC", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).replace(" at ", ", ")} UTC`;
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" });

function Item({ contestId, slug }: { contestId: string; slug: string }) {
  const contest = ITEM_CONTESTS[contestId];
  const kind = itemKind(contest);
  const { label, finished } = (DEEP_CONTESTS as readonly Contest[]).find((c) => c.id === contestId)!;
  const vote = useVote(contestId, finished);
  const { data: item, isError } = useQuery({
    queryKey: ["itemPage", contestId, slug],
    queryFn: () => loadItem(contestId, slug),
    staleTime: Infinity,
  });
  const name = item?.item;
  useEffect(() => {
    if (name) document.title = `${name} · ${label} · Deep by Seer`;
  }, [name, label]);

  return (
    <main className="sa-main ip-page">
      <a className="sa-back" href={contestPath(contestId)}>
        ← {label}
      </a>
      {item ? (
        <>
          <Head contestId={contestId} slug={slug} item={item} kind={kind} finished={finished} vote={vote} />
          <Facts item={item} contest={contest} kind={kind} />
          <div className="ip-layout">
            <aside className="ip-side" aria-label="Market">
              {vote.isOpen && contest.howToVote && (
                <section className="ip-vote">
                  <h2>Voting in this round?</h2>
                  <a className="ef-btn ef-btn--neutral ef-btn--pill ef-btn--block" href={contest.howToVote} target="_blank" rel="noopener noreferrer">
                    How to vote ↗
                  </a>
                </section>
              )}
              <PriceCard contestId={contestId} slug={slug} kind={kind} finished={finished} />
            </aside>
            <Article item={item} contest={contest} kind={kind} isOpen={vote.isOpen} />
          </div>
        </>
      ) : isError ? (
        <LoadFailed title="This page could not be loaded" onRetry={() => window.location.reload()} />
      ) : (
        <LoadingNote>Loading the page…</LoadingNote>
      )}
    </main>
  );
}

/* ---------- The text ---------- */

interface HeadProps {
  contestId: string;
  slug: string;
  item: ItemContent;
  kind: ItemKind;
  finished: boolean;
  vote: ReturnType<typeof useVote>;
}

function Head({ contestId, slug, item, kind, finished, vote }: HeadProps) {
  const url = SITE + itemPath(contestId, slug);
  const issue = new URLSearchParams({
    title: `Correction: ${item.item}`,
    body: `Page: ${url}\n\nWhat is wrong:\n\nSource:\n`,
  });
  return (
    <header className="dp-head">
      <div className="dp-head-text">
        <p className="dp-status">
          {vote.isOpen ? (
            <span className="ef-badge ef-badge--pos">{kind.open}</span>
          ) : (
            <span className="ef-badge">{finished ? "Ended" : "Voting closed"}</span>
          )}
          {vote.closes && (
            <span>
              {vote.isOpen ? "Closes" : "Closed"} {utc(vote.closes)}
            </span>
          )}
        </p>
        <Name>{item.item}</Name>
        <p className="sa-lede">
          {item.summary.text}
          <Refs item={item} ids={item.summary.sources} />
        </p>
      </div>
      <div className="dp-ctas">
        <ShareButton url={url} title={item.item} />
        <a
          className="ef-btn ef-btn--neutral ef-btn--pill"
          href={`https://github.com/seer-pm/ai-prediction-markets/issues/new?${issue}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          Suggest a correction ↗
        </a>
      </div>
    </header>
  );
}

/** An item's name: a repository's breaks after its slash, and on a phone it is as large as its longest word allows */
function Name({ children }: { children: string }) {
  const longest = Math.max(...children.split(/[\s/-]+/).map((word) => word.length));
  return (
    <h1 className="sa-h1 ip-h1" style={{ "--longest": longest } as CSSProperties}>
      {children.split(/(?<=\/)/).map((part, i) => (
        <Fragment key={i}>
          {i > 0 && <wbr />}
          {part}
        </Fragment>
      ))}
    </h1>
  );
}

/** A phone opens its own share sheet, a computer copies the address */
function ShareButton({ url, title }: { url: string; title: string }) {
  const [state, setState] = useState<"idle" | "copied" | "refused">("idle");
  useEffect(() => {
    if (state !== "copied") return;
    const timer = setTimeout(() => setState("idle"), 2000);
    return () => clearTimeout(timer);
  }, [state]);
  const share = async () => {
    if (typeof navigator.share === "function" && window.matchMedia("(pointer: coarse)").matches) {
      try {
        return await navigator.share({ title, url });
      } catch (error) {
        // Closed without choosing an app
        if ((error as Error).name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setState("copied");
    } catch {
      setState("refused");
    }
  };
  return (
    <span className="ip-share">
      <button type="button" className="ef-btn ef-btn--neutral ef-btn--pill" onClick={() => void share()}>
        {state === "copied" ? "Link copied" : "Share this page"}
      </button>
      <span className="ip-share-note" role="status">
        {state === "copied" && <span className="ef-sr-only">Link copied</span>}
        {state === "refused" && "Your browser did not allow the copy. Copy the address of this page instead."}
      </span>
    </span>
  );
}

/** The sources of one claim, by their number in the list at the end of the page */
function Refs({ item, ids }: { item: ItemContent; ids: SourceId[] }) {
  const order = Object.keys(item.sources);
  return (
    <span className="ip-refs">
      {/* Keeps the first number on the line of the last word */}
      {"\u00a0"}
      {[...ids].sort((a, b) => order.indexOf(a) - order.indexOf(b)).map((id) => (
        <a key={id} href={item.sources[id].url} target="_blank" rel="noopener noreferrer" title={item.sources[id].title} aria-label={`Source: ${item.sources[id].title}`}>
          {order.indexOf(id) + 1}
        </a>
      ))}
    </span>
  );
}

function Facts({ item, contest, kind }: { item: ItemContent; contest: ItemContest; kind: ItemKind }) {
  const asked = contest.askedUsd?.[item.item];
  return (
    <dl className="dp-stats ip-facts">
      {asked !== undefined && (
        <div>
          <dt>Asked for</dt>
          <dd>{dollars(asked)}</dd>
        </div>
      )}
      {kind.facts.map(({ key, label }) => (
        <div key={key}>
          <dt>{label}</dt>
          <dd>
            {item.facts[key].value}
            <Refs item={item} ids={item.facts[key].sources} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Article({ item, contest, kind, isOpen }: { item: ItemContent; contest: ItemContest; kind: ItemKind; isOpen: boolean }) {
  const asked = contest.askedUsd?.[item.item];
  // All the lines from one place, as a budget is: said once, beside the heading
  const [first] = item.parts;
  const isOneSource = item.parts.length > 0 && item.parts.every((part) => part.sources.join() === first.sources.join());
  const sources = Object.values(item.sources);
  const read = sources.every((source) => source.read === sources[0].read) ? sources[0].read : undefined;
  const most = Math.max(...item.parts.map((part) => part.usd ?? 0));
  const points = (title: string, claims: Claim[], tone: "for" | "against"): ReactNode => (
    <section className={`ip-case ip-case--${tone}`}>
      <h2 className="sa-h2">{title}</h2>
      <ul>
        {claims.map((claim) => (
          <li key={claim.text}>
            {claim.text}
            <Refs item={item} ids={claim.sources} />
          </li>
        ))}
      </ul>
    </section>
  );
  return (
    <div className="ip-text">
      {!isOpen && item.decision && (
        <section className={`ip-box ${item.decision.approved ? "ip-box--yes" : "ip-box--no"}`}>
          <h2>{item.decision.title}</h2>
          <p>
            {item.decision.text}
            <Refs item={item} ids={item.decision.sources} />
          </p>
        </section>
      )}
      <div className="ip-cases">
        {points(kind.for, item.for, "for")}
        {points(kind.against, item.against, "against")}
      </div>
      {isOpen && item.swing && (
        <section className="ip-box">
          <h2>{kind.swing}</h2>
          <p>
            {item.swing.text}
            <Refs item={item} ids={item.swing.sources} />
          </p>
        </section>
      )}
      <section>
        <h2 className="sa-h2">
          {kind.parts(asked === undefined ? undefined : dollars(asked))}
          {isOneSource && <Refs item={item} ids={first.sources} />}
        </h2>
        {item.partsNote && (
          <p className="ip-parts-note">
            {item.partsNote.text}
            <Refs item={item} ids={item.partsNote.sources} />
          </p>
        )}
        {item.parts.length > 0 && (
          <ul className={kind.partsAreAmounts ? "ip-parts ip-parts--usd" : "ip-parts"}>
            {item.parts.map((part) => (
              <li key={part.label}>
                <span className="ip-part-name">
                  {part.label}
                  {!isOneSource && <Refs item={item} ids={part.sources} />}
                </span>
                {part.usd !== undefined ? (
                  <>
                    <span className="ip-bar" aria-hidden="true">
                      <span style={{ width: `${(100 * part.usd) / most}%` }} />
                    </span>
                    <span className="ip-usd">{dollars(part.usd)}</span>
                  </>
                ) : (
                  <span className="ip-part-note">{part.note}</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h2 className="sa-h2">Sources</h2>
        {read && <p className="ip-read-on">Read {day(read)}</p>}
        <ol className="ip-sources">
          {sources.map((source) => (
            <li key={source.url}>
              <a href={source.url} target="_blank" rel="noopener noreferrer">
                {source.title} ↗
              </a>
              {!read && ` read ${day(source.read)}`}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

/* ---------- The price, live ---------- */

function PriceCard({ contestId, slug, kind, finished }: { contestId: string; slug: string; kind: ItemKind; finished: boolean }) {
  const { data, error } = useDeepEnvData();
  const rows = useMemo(() => (data ? rankingRows(data, contestId) : undefined), [data, contestId]);
  const row = rows?.find((r) => itemSlug(r.name) === slug);
  const result = useMarketResult(row?.seer);
  const settled = result.data;
  return (
    <section className="if-trade ip-price" aria-label="Price">
      <div className="if-trade-head">
        <h2 className="if-trade-title">{settled != null ? "Result" : finished ? "Last price" : "What traders expect"}</h2>
      </div>
      {!rows ? (
        error ? (
          <p>
            <Unread onRetry={retryFailedReads}>The price could not be read.</Unread>
          </p>
        ) : (
          <p>
            <Wait>Reading the price…</Wait>
          </p>
        )
      ) : !row ? (
        // The contest's own data has come without this item: one of its reads failed
        <p>
          <Unread onRetry={() => window.location.reload()}>The price could not be read.</Unread>
        </p>
      ) : (
        <>
          {settled != null ? (
            <p className="ip-big ip-big--word">{settled === "invalid" ? "Invalid" : kind.result(settled)}</p>
          ) : (
            <Price row={row} kind={kind} finished={finished} />
          )}
          {finished && result.isError && (
            <p className="dp-one-note">
              <Unread onRetry={() => result.refetch()}>The result could not be read.</Unread>
            </p>
          )}
          {finished ? (
            <>
              <p className="dp-one-note">
                Winning tokens redeem for {collateral.symbol}
                {settled != null ? "." : " once the result is in."}
              </p>
              {settled != null && (
                <a className="ef-btn ef-btn--primary ef-btn--block" href={`/run?id=${contestId}`}>
                  Redeem your positions →
                </a>
              )}
            </>
          ) : (
            settled == null && <Trade contestId={contestId} row={row} rows={rows} />
          )}
          {row.seer && (
            <a className="ef-btn ef-btn--ghost ef-btn--block" href={seerMarketUrl(row.seer)} target="_blank" rel="noopener noreferrer">
              Open on Seer ↗
            </a>
          )}
        </>
      )}
    </section>
  );
}

const percent = (value: number | null | undefined) => (typeof value === "number" ? `${value.toFixed(1)}%` : "No price");

function Price({ row, kind, finished }: { row: RankingRow; kind: ItemKind; finished: boolean }) {
  return (
    <p className="ip-big">
      <b className={typeof row.value === "number" ? undefined : "ip-big--none"}>{percent(row.value)}</b>{" "}
      {typeof row.value === "number" && <span>{finished ? kind.price.ended : kind.price.open}</span>}
    </p>
  );
}

/**
 * The contest page's own Buy/Sell box where the item is a market of its own; elsewhere (Round 3, whose
 * markets are paid for with another market's token) the way to the page that trades it.
 */
function Trade({ contestId, row, rows }: { contestId: string; row: RankingRow; rows: RankingRow[] }) {
  const picked = useMemo(() => (row.seer ? { name: row.name, seer: row.seer } : undefined), [row.name, row.seer]);
  const isOwn = useMemo(() => areOwnMarkets(rows.flatMap((r) => [r.seer, r.seerDown].flatMap((seer) => (seer ? [{ seer }] : [])))), [rows]);
  const { data: market, isError, isLoading, refetch } = useTradeMarket(picked?.seer);
  const all = useMemo(() => (picked ? [picked] : []), [picked]);
  if (!picked) return null;
  if (isLoading)
    return (
      <p>
        <Wait>Loading…</Wait>
      </p>
    );
  if (isError && !market)
    return (
      <p className="dp-one-note">
        <Unread onRetry={() => refetch()}>This market could not be read, so it can't be traded here now.</Unread>
      </p>
    );
  if (market && isOwn && !market.isConditional && !market.isSettled)
    return (
      <>
        <OutcomeTrade picked={picked} market={market} />
        <ReadinessRail variant="step" />
        <CardWallet />
        <LimitOrders rows={all} />
      </>
    );
  return (
    <a className="ef-btn ef-btn--primary ef-btn--block" href={contestPath(contestId)}>
      Trade this contest →
    </a>
  );
}
