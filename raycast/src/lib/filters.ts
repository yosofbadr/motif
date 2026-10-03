import type { CategoryCounts } from "./types";

/**
 * Raycast allows one dropdown per view, so each of its values names a whole
 * filter: everything, favourites, clips, or `library|category`, where either
 * part may be empty.
 */
export const ALL = "__all";
export const FAVOURITES = "__favourites";
export const CLIPS = "__clips";
export const filterFor = (library: string, category = "") => `${library}|${category}`;

/** The library a filter narrows to, if it does. */
export const filterLibrary = (filter: string) => (filter.includes("|") ? filter.split("|")[0] : "") || undefined;

/** The filter as arguments for `motif search`. */
export function filterArgs(filter: string): string[] {
  if (filter === ALL) return [];
  if (filter === FAVOURITES) return ["--favourites"];
  if (filter === CLIPS) return ["--with-clips"];
  const [library, category] = filter.split("|");
  return [...(library ? ["--library", library] : []), ...(category ? ["--category", category] : [])];
}

/** The same filter as query parameters for the server. */
export function filterParams(filter: string): Record<string, string> {
  if (filter === ALL) return {};
  if (filter === FAVOURITES) return { favourites: "1" };
  if (filter === CLIPS) return { clips: "1" };
  const [library, category] = filter.split("|");
  return { ...(library && { library }), ...(category && { category }) };
}

/** Whether the dropdown offers this filter. A remembered one may name a library that is gone. */
export function isOffered(filter: string, counts: CategoryCounts = { sources: [], categories: [] }): boolean {
  const { sources, categories } = counts;
  return (
    [ALL, FAVOURITES, CLIPS].includes(filter) ||
    sources.some((source) => filter === filterFor(source.id)) ||
    categories.some((row) => filter === filterFor("", row.category) || filter === filterFor(row.sourceId, row.category))
  );
}

/** Totals over all libraries, largest first. */
export function categoryTotals({ categories }: CategoryCounts): [category: string, count: number][] {
  const totals = new Map<string, number>();
  for (const { category, count } of categories) totals.set(category, (totals.get(category) ?? 0) + count);
  return [...totals].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

const PLURALS: Record<string, string> = {
  animation: "Animations",
  background: "Backgrounds",
  button: "Buttons",
  cursor: "Cursors",
  effect: "Effects",
  icon: "Icons",
  input: "Inputs",
  overlay: "Overlays",
};

/** "background" is "Backgrounds" and "data-display" is "Data Display". */
export const categoryTitle = (category: string) =>
  PLURALS[category] ??
  category
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
