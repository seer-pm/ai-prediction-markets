/** The rows of a predictions file; throws, in words for the reader, when it has none to give */
export function readPredictions<T>(parseFn: (text: string) => T[], text: string): T[] {
  const rows = parseFn(text);
  if (rows.length === 0) throw new Error("That file parsed to zero rows. Check the column headers and try again.");
  return rows;
}
