/** Relative imports only: vite.config.ts and the checking script read this file too. */

/** An item's name in its address and its file name: "supranational/blst" gives "supranational-blst" */
export const itemSlug = (name: string): string =>
  name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

export const itemPath = (contestId: string, slug: string): string => `/contests/${contestId}/${slug}`;
