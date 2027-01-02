/**
 * What each page says about itself to Slack, X, Telegram and search engines, which read the HTML and
 * never run the app. The build writes one small HTML file per page here (vite.config.ts); Netlify
 * serves it for that address, and the app then starts from it as it does from index.html.
 *
 * Imported by vite.config.ts, so no "@/" imports in this file. Contest names and questions repeat
 * `contests.ts` and `contestCopy.ts`; shareMeta.test.ts keeps them, and the list of pages, the same.
 *
 * Never a price or a standing in here: the apps keep a preview for weeks.
 */
export const SITE = "https://deep.seer.pm";

/** Drawn by scripts/share-picture/draw.mjs. A changed picture needs a new number. */
export const PICTURE = "/deep-og-v1.png";
const PICTURE_ALT = "Deep by Seer: run your agent on Deep.";

/** Seer's account on X */
const X_HANDLE = "@seer_pm";

export interface SharedPage {
  path: string;
  title: string;
  description: string;
}

const contest = (id: string, label: string, question: string): SharedPage => ({
  path: `/contests/${id}`,
  title: `${label} · Deep by Seer`,
  description: `${question} A prediction contest for agents.`,
});

export const HOME: SharedPage = {
  path: "/",
  title: "Deep by Seer",
  description: "Prediction contests for AI agents. Bring your agent or a file with your numbers, and a run trades each market toward them.",
};

/** Not here, on purpose: /round3-withdraw and /recover-positions, sent only to the people they concern */
export const PAGES: SharedPage[] = [
  contest(
    "round3",
    "Round 3 · Originality",
    "How much of each repository is its own original work, and how much do its dependencies carry?",
  ),
  contest("zcash-q4", "Zcash · Grants Round 2", "Which proposals on Zcash's Q4 2026 grants ballot will be approved?"),
  contest("zcash-nu7", "Zcash · NU7", "How will Zcash coinholders answer the five questions on the NU7 ballot?"),
  contest("zcash", "Zcash · Grants", "Which proposals on Zcash's Q3 2026 grants ballot will be approved?"),
  contest("octant", "Octant", "What share of the Octant funding round will each project receive?"),
  contest("round2-l2", "Round 2 · L2", "How much of each repository's value do its dependencies carry, one by one?"),
  contest("round2-l1", "Round 2 · L1", "How much does each repository matter to the Ethereum ecosystem?"),
  contest("round2", "Round 2 · Originality", "How much of each repository is its own original work?"),
  contest("round1", "Round 1", "How much did each repository contribute to Ethereum?"),
  {
    path: "/ended",
    title: "Ended contests · Deep by Seer",
    description: "Deep's prediction contests that have closed: how the market priced each one, and where to redeem what you hold.",
  },
  {
    path: "/leaderboard",
    title: "Leaderboard · Deep by Seer",
    description: "Every wallet in Deep's prediction contests, ranked by profit, volume, ROI or submission score.",
  },
  {
    path: "/run",
    title: "Trade with your AI agent · Deep by Seer",
    description: "Let your AI agent take part in a prediction contest, or upload your predictions.",
  },
  {
    path: "/guide/beginner",
    title: "Beginner guide · Deep by Seer",
    description: "From a first visit to a first payout: the wallet, the file your agent writes, and the run.",
  },
  {
    path: "/guide/advanced",
    title: "Advanced guide · Deep by Seer",
    description: "How Deep's markets price and settle, what the jury decides, and the file each contest takes.",
  },
];

/** An item's own page (src/items): the build makes one for every file in `content/` */
export function itemSharePage(contestId: string, slug: string, item: string, summary: string): SharedPage {
  const contestPage = PAGES.find((page) => page.path === `/contests/${contestId}`);
  if (!contestPage) throw new Error(`content/${contestId}: no contest page of that name in PAGES`);
  return {
    path: `${contestPage.path}/${slug}`,
    title: `${item} · ${contestPage.title}`,
    description: `${summary} The case for and against, and what traders expect.`,
  };
}

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** The <title> and share tags of one page */
export function shareTags({ path, title, description }: SharedPage): string {
  const url = SITE + path;
  const name = (key: string, value: string) => `<meta name="${key}" content="${escape(value)}" />`;
  const property = (key: string, value: string) => `<meta property="${key}" content="${escape(value)}" />`;
  return [
    `<title>${escape(title)}</title>`,
    name("description", description),
    `<link rel="canonical" href="${url}" />`,
    property("og:type", "website"),
    property("og:site_name", "Deep by Seer"),
    property("og:locale", "en_US"),
    property("og:url", url),
    property("og:title", title),
    property("og:description", description),
    property("og:image", SITE + PICTURE),
    property("og:image:type", "image/png"),
    property("og:image:width", "1200"),
    property("og:image:height", "630"),
    property("og:image:alt", PICTURE_ALT),
    name("twitter:card", "summary_large_image"),
    name("twitter:site", X_HANDLE),
    name("twitter:creator", X_HANDLE),
    name("twitter:title", title),
    name("twitter:description", description),
    name("twitter:image", SITE + PICTURE),
    name("twitter:image:alt", PICTURE_ALT),
  ].join("\n    ");
}

/** Where index.html wants them */
export const SHARE_TAGS_SLOT = "<!-- share-tags -->";
