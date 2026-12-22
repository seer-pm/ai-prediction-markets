/** The rows of a predictions file; throws, in words for the reader, when it has none to give */
export function readPredictions<T>(parseFn: (text: string) => T[], text: string): T[] {
  const rows = parseFn(text);
  // A parser throws on anything it can't read, and passes over only a row without a number
  if (rows.length === 0) throw new Error("No row in that file has a number yet. Fill in at least one and load it again.");
  return rows;
}

/** Beside a contest's predictions in this browser: the file's name, and how many of its rows had no number */
export const fileNameKey = (storageKey: string) => `${storageKey}-file`;
const blankRowsKey = (storageKey: string) => `${storageKey}-blank`;

const keep = (key: string, value: unknown) => {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode or a full store: the rows are loaded all the same
  }
};

const kept = <V>(key: string, none: V): V => {
  try {
    const value = window.localStorage.getItem(key);
    return value ? JSON.parse(value) : none;
  } catch {
    return none;
  }
};

export const loadedFileName = (storageKey: string) => kept(fileNameKey(storageKey), "") || "Your file";
export const blankRowsOf = (storageKey: string) => kept(blankRowsKey(storageKey), 0);

/** Reads a predictions file and notes what it was */
export function loadPredictions<T>(storageKey: string, name: string, parseFn: (text: string) => T[], text: string): T[] {
  const rows = readPredictions(parseFn, text);
  const lines = text.split("\n").filter((line) => line.trim()).length - 1;
  keep(fileNameKey(storageKey), name);
  keep(blankRowsKey(storageKey), Math.max(0, lines - rows.length));
  return rows;
}
