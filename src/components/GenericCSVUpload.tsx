import { Button, Dialog } from "@/components/ui";
import { downloadSample, type SampleCsvConfig } from "@/utils/sampleCsv";
import { useEffect, useState } from "react";
import { CsvFilePanel } from "./predictions/CsvFilePanel";

export interface CSVFormatInfo {
  /** CSV headers line, e.g. "repo,parent,weight" */
  headers: string;
  /** Example CSV rows displayed in the format box */
  exampleRows: string[];
  /** Description below the format box */
  description: string;
  /**
   * The column a reader clears — or leaves out a row of — to skip an entry: "weight",
   * "prediction", and so on. Named in the note below the format box, since every contest treats an
   * entry with no number as "no view" and trades nothing for it.
   */
  valueColumn: string;
}

interface GenericCSVUploadProps<T> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDataParsed: (data: T[]) => void;
  parseFn: (text: string) => T[];
  formatInfo: CSVFormatInfo;
  sampleConfig: SampleCsvConfig;
  /** The tab's predictions storage key — the dropzone keeps the loaded file's name beside it. */
  storageKey: string;
  /** How many predictions the tab holds now. */
  loadedCount: number;
}

/** Loads predictions into an ended contest, to compare them with its prices. An open one has "Trade with CSV". */
export function GenericCSVUpload<T>({
  open,
  onOpenChange,
  onDataParsed,
  parseFn,
  formatInfo,
  sampleConfig,
  storageKey,
  loadedCount,
}: GenericCSVUploadProps<T>) {
  // Stays open after a load so the dropzone's "current file" is actually seen — closing on parse
  // left the table to change behind the popup with nothing saying it worked.
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (open) setLoaded(false);
  }, [open]);

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Upload predictions"
      description={formatInfo.description}
      size="md"
      footer={
        loaded && (
          <Button variant="primary" onClick={() => onOpenChange(false)} fullWidth>
            Done
          </Button>
        )
      }
    >
      <CsvFilePanel
        parseFn={parseFn}
        storageKey={storageKey}
        loadedCount={loadedCount}
        formatInfo={formatInfo}
        downloads={[{ label: "Sample CSV", onClick: () => downloadSample(sampleConfig) }]}
        onDataParsed={(rows) => {
          onDataParsed(rows);
          setLoaded(true);
        }}
      />
    </Dialog>
  );
}
