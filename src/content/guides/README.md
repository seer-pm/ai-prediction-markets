# User guides

Deep's user guides, shown in the app at:

| Page | File |
|---|---|
| `/guide/beginner` (header "Guide" link and the menu's "Guide") | `beginner.md` |
| `/guide/advanced` (contest pages' "How Deep settles →", which opens `#how-a-contest-settles`) | `advanced.md` |

Edit the Markdown and the page updates; nothing else needs to change. The page is drawn by
`src/components/pages/GuidePage.tsx` (Markdown imported as raw text and rendered with `marked` in `guides.ts`) in the InfoFi prose
styles (`.dp-guide` in `src/infofi/deep-app.css`). The route is `/guide/<slug>` (`src/utils/views.ts`); a new guide is
one more entry in `GUIDES` in `src/components/pages/guides.ts`.

- Headings get anchors from their text: `## How a contest settles` can be linked as `/guide/advanced#how-a-contest-settles`
  (deep.js's "How Deep settles →" uses that one through `GUIDE_URL` in `src/infofi/deepRuntime.ts`, so keep the
  heading or update it there).
- Links starting with `http` open in a new tab with ↗; links like `/run` or `/guide/advanced#csv-formats` stay in the app.
- Screenshots live in `public/guide/` and are referenced as `/guide/name.png`. Take them from the app at desktop width
  (2x pixel density), cropped to the part being explained, with no wallet address or personal data visible.
- A small picture (a dialog) can be capped in width: `![Alt text](/guide/upload-dialog.png "=560")`.
- Tables use the usual Markdown pipes; they scroll sideways on a phone.
- `src/components/pages/GuidePage.test.tsx` fails if an in-app link, a `#section` anchor or an image path points nowhere.
