/**
 * One repository, however its name is written: with or without `https://github.com/`, a slash at the end, in
 * capitals or not. The Run page reads a file by the same rule (`keyOf` in `infofi/vendor/deep.js`).
 */
export const repoKey = (name: string) =>
  name.trim().replace(/^https?:\/\/(www\.)?github\.com\//i, "").replace(/\/+$/, "").toLowerCase();

/**
 * A file's rows under the contest's own names, and the names that are none of its repositories. What the window
 * says of a file and what a run trades both come from here, so they can't differ.
 */
export const matchRepos = <T extends { repo: string }>(rows: T[], repos: string[]) => {
  const own = new Map(repos.map((repo) => [repoKey(repo), repo]));
  const byRepo: { [repo: string]: T } = {};
  const unknown: string[] = [];
  for (const row of rows) {
    const repo = own.get(repoKey(row.repo));
    if (repo === undefined) unknown.push(row.repo);
    else byRepo[repo] = row;
  }
  return { byRepo, unknown };
};
