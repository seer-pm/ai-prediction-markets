import { Button } from "@/components/ui";
import { DownloadIcon } from "@/components/ui/icons";
import { blankRowsOf } from "@/utils/readPredictions";
import type { CSVFormatInfo } from "../GenericCSVUpload";
import { PredictionDropzone } from "./PredictionDropzone";

/** What the loaded file means for the contest's own list */
export interface FileCheck {
  /** One entry of the contest: "proposal", "repository" */
  one: string;
  many: string;
  /** How many the contest has; 0 while they are not known yet */
  total: number;
  /** Names in the file that are not in the contest */
  unknown: string[];
}

export interface FileDownload {
  label: string;
  onClick: () => void;
  disabled?: boolean;
}

interface Props<T> {
  parseFn: (text: string) => T[];
  onDataParsed: (rows: T[]) => void;
  storageKey: string;
  loadedCount: number;
  problem?: string;
  formatInfo: CSVFormatInfo;
  /** The files to start from */
  downloads: FileDownload[];
  check?: FileCheck;
  onClear?: () => void;
}

/** What was read, what was skipped and what is left alone: nothing in a file goes missing without a word */
function ReadReport({ storageKey, loadedCount, valueColumn, check }: { storageKey: string; loadedCount: number; valueColumn: string; check?: FileCheck }) {
  const blank = blankRowsOf(storageKey);
  const unknown = check?.unknown ?? [];
  const read = loadedCount - unknown.length;
  const missing = check?.total ? Math.max(0, check.total - read) : 0;
  const rows = (n: number) => (n === 1 ? "1 row" : `${n} rows`);
  return (
    <ul className="dp-read" aria-live="polite">
      <li>
        <b>{read === 1 ? "1 prediction" : `${read} predictions`} read</b>
        {check?.total ? ` of ${check.total} ${check.many}` : ""}
      </li>
      {blank > 0 && (
        <li>
          {rows(blank)} skipped: no {valueColumn} in {blank === 1 ? "it" : "them"}
        </li>
      )}
      {unknown.length > 0 && (
        <li className="is-problem">
          {rows(unknown.length)} skipped: not a {check?.one} of this contest ({unknown.slice(0, 3).join(", ")}
          {unknown.length > 3 ? ` and ${unknown.length - 3} more` : ""})
        </li>
      )}
      {missing > 0 && (
        <li>
          {missing} {missing === 1 ? check?.one : check?.many} without a prediction: not traded
        </li>
      )}
    </ul>
  );
}

/** Loading a predictions file: the files to start from, what it must look like, and what was read */
export function CsvFilePanel<T>({
  parseFn, onDataParsed, storageKey, loadedCount, problem, formatInfo, downloads, check, onClear,
}: Props<T>) {
  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-rule bg-sunken px-4 py-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <p className="text-label font-semibold text-ink-3">Expected columns</p>
          <div className="flex flex-wrap gap-1">
            {downloads.map(({ label, onClick, disabled }) => (
              <Button key={label} size="sm" variant="ghost" onClick={onClick} disabled={disabled} iconLeft={<DownloadIcon />}>
                {label}
              </Button>
            ))}
          </div>
        </div>
        <pre className="overflow-x-auto rounded-md border border-rule bg-surface p-3 font-mono text-micro leading-relaxed text-ink-2">
          <span className="text-ink-3">{formatInfo.headers}</span>
          {formatInfo.exampleRows.map((row) => `\n${row}`)}
          <span className="text-ink-4">{"\n…"}</span>
        </pre>
        <p className="mt-3 text-micro leading-relaxed text-ink-3">
          You don't need to predict every outcome. Leave a row out of the file, or leave its{" "}
          <span className="font-mono text-ink-2">{formatInfo.valueColumn}</span> blank, and that entry is skipped — it
          gets no target and is never traded.
        </p>
      </div>

      <PredictionDropzone
        parseFn={parseFn}
        storageKey={storageKey}
        loadedCount={loadedCount}
        problem={problem}
        onDataParsed={onDataParsed}
      />

      {check && loadedCount > 0 && (
        <div className="dp-read-row">
          <ReadReport storageKey={storageKey} loadedCount={loadedCount} valueColumn={formatInfo.valueColumn} check={check} />
          {onClear && (
            <Button size="sm" variant="ghost" onClick={onClear}>
              Clear
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
