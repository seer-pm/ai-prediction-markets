import { ITEM_CONTESTS } from "./contests";
import { itemPath, itemSlug } from "./slug";
import type { ItemContent } from "./types";

/** The files themselves, each fetched only when its page is opened */
const FILES = import.meta.glob<ItemContent>("/content/*/*.json", { import: "default" });

const fileOf = (contestId: string, slug: string) =>
  contestId in ITEM_CONTESTS ? FILES[`/content/${contestId}/${slug}.json`] : undefined;

export const hasItemPage = (contestId: string | null, slug: string | null): boolean =>
  !!contestId && !!slug && !!fileOf(contestId, slug);

/** The address of an item's page; nothing for an item that has none */
export const itemPageOf = (contestId: string, name: string): string | undefined => {
  const slug = itemSlug(name);
  return hasItemPage(contestId, slug) ? itemPath(contestId, slug) : undefined;
};

export const loadItem = (contestId: string, slug: string): Promise<ItemContent> => {
  const load = fileOf(contestId, slug);
  return load ? load() : Promise.reject(new Error(`No page for ${contestId}/${slug}`));
};
