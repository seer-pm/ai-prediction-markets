/* eslint-disable @typescript-eslint/no-explicit-any */
import { downloadCsv } from "./common";

/** The rows vary per contest */
export interface SampleCsvConfig {
  columns: { key: string; title: string }[];
  /** Maps each sample item to a flat record matching the columns */
  dataMapper: (item: any) => Record<string, any>;
  sampleData: any[];
  filename: string;
}

export const downloadSample = ({ columns, sampleData, dataMapper, filename }: SampleCsvConfig) =>
  downloadCsv(columns, sampleData.map(dataMapper), filename);
