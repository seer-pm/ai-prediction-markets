# Item pages

One page per entry of a contest (a grant proposal, a repository), at `/contests/<contest>/<item>`. Each page is
one file here: `content/<contest>/<item>.json`. The page, its share preview and the "Read" link in the ranking
follow from the file. An item without a file has no page and no link.

The price, the result, the closing date and the amount asked for are read live or from the site's own lists.
Never write them in a file.

## A new contest

1. Add it to `src/items/contests.ts`: its kind, its item names and, for grants, the amount each one asked for
   and the link that explains how to vote. The names must be the ones its ranking shows.
2. Look at the kinds in `src/items/kinds.ts`: `grants` and `originality`. If neither fits, add one. It names the
   two sides, the key facts and the last section.
3. Check the contest's closing date in `agent/contests.ts`. Without one, the page shows no date.
4. Write the files, as below.

## One item

1. Read the sources first: the application and its comments, the forum thread, the repository's README, its list
   of dependencies and its code. Use only what its author, the organiser or the code itself says. No news, no
   summaries, no memory.
2. Copy a file of the same kind and fill it in. `src/items/types.ts` explains each field.
3. Give every claim the source that shows it. Link a file on GitHub at a full commit id.
4. `npm run check:items -- <item>` until it says the file is right. With the `gh` program signed in, the links to
   GitHub take seconds.
5. Commit the file, then let a fresh reader check every claim against its source. Give them the file and the
   sources, not your opinion. They also say what the sources say that the page leaves out. Correct what they
   find, run the check again, and let a fresh reader read each corrected sentence once more: git shows which
   ones changed since the commit.
6. Look at the page at 1440 and 390 wide.

`npm run build` and the unit tests run the same check without the links, so a broken file stops the deploy.

## What to write

- Three points on each side, equally strong. Take the best argument each side really has. Where a side honestly has
  no third one, leave it at two: the check lists the page, so a person can look.
- Each page says what is particular to its own item. The check refuses a sentence that another page nearly has.
- Don't look at the market price while you write, or the text will argue for it.
- A point is a fact that the reader can look up. Write "LeoDex counts 1,500 swaps" when only LeoDex says so.
- Short, plain sentences. No praise, no guesses. The check lists the words that it refuses.
- `swing` is the one open question that could still change the outcome. The page hides it after the vote.
- `decision` is the official result of a vote. Add it from the organiser's announcement when the vote is over.
- Two sides after the vote: write what a voter could read before it closed, without hindsight. Best is a writer
  who does not know the result.
- Grants: the amounts in `parts` are the application's own budget lines and add up to the amount asked for. Where it
  gives no split, leave `parts` empty and say in `partsNote` how the amount was reached. Where its lines add up to
  another sum, `partsNote` says why. Never invent a part.
- Grants facts have one form on every page:
  - `workDone`: "Sep to Nov 2026" or "Nov 2026", as the application has it.
  - `otherGrants`: "None, it says", or the sum and who gave it.
  - `replies`: posts by others than the applicant and the organiser in its own thread until voting closed, as
    "5 from 3 people", "1 from one person" or "None".
- A security report: only what the applicant, the project or the published advisory says, the effect in general
  words and the version that fixed it. Never how the attack works.
- Originality: `parts` are the main projects it builds on, each with what it does there. For a specification or a
  list these are the documents and projects it takes from.
- Originality facts have one form on every page:
  - `lastScore`: the UP share of the repository's market in the round before, as "70%". "Not scored" if the jury
    did not pick it.
  - `started`: month and year of the oldest commit, as "June 2020", with a link to that commit.
  - `language`: the one or two languages that most of its code is written in.
  - `packages`: how many outside packages its main product needs to run, as the file that lists them has it.
    "Outside" means not made in this repository. Leave out those only for tests or building, and optional ones.
    Write "About 60" if a reader can't get the exact number from the cited file. "None", or "None, it is text" for a document.

## Keep it true

Sources change. Read a file again when its contest has a new stage (a vote ends, an application is edited), and
set `read` to that day.
