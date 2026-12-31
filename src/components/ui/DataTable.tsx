import { cn } from "@/utils/cn";
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
  type ThHTMLAttributes,
  type TdHTMLAttributes,
} from "react";
import { ChevronDownIcon } from "./icons";
import { Skeleton } from "./Skeleton";

/**
 * The shared table shell. Five near-identical implementations used to carry
 * their own copies of these class strings; this one also right-aligns numbers
 * and pins both the header and the first column while you scan.
 */

/**
 * The scroll box the table lives in.
 *
 * `overflow-x` alone still makes this a scroll container on both axes, so a
 * sticky header inside it resolves against this box rather than the viewport —
 * offsetting the header by the app-bar height parked it in the middle of the
 * rows. Bounding the height instead makes the box the intended scroll context:
 * the header pins to its top, the first column pins to its left, and a
 * two-hundred-row diff doesn't stretch the page.
 */
export function TableScroller({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  // The winner's wide-table cues (core.css .ef-table-wrap / .ef-scroll-hint, ui.js): a rule after the
  // pinned first column once scrolled sideways, and on phones a hint under a table that scrolls.
  const ref = useRef<HTMLDivElement>(null);
  const [scrolledX, setScrolledX] = useState(false);
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWide(el.scrollWidth > el.clientWidth + 1);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, []);
  return (
    <>
      <div
        ref={ref}
        onScroll={(e) => setScrolledX(e.currentTarget.scrollLeft > 0)}
        className={cn(
          "dp-table-scroll max-h-[min(72vh,46rem)] overflow-auto overscroll-contain",
          scrolledX && "is-scrolled-x",
          className,
        )}
      >
        {children}
      </div>
      {wide && (
        <p className="ef-scroll-hint dp-scroll-hint" aria-hidden="true">
          Scroll sideways for more columns →
        </p>
      )}
    </>
  );
}

export function Table({
  children,
  minWidth = 720,
  className,
}: {
  children: ReactNode;
  minWidth?: number;
  className?: string;
}) {
  return (
    <table
      // `border-separate` (with zero spacing) rather than `border-collapse`:
      // collapsed borders are dropped from sticky sections, so the header rule
      // would disappear the moment the header pinned.
      className={cn("ef-table dp-table", className)}
      style={{ minWidth }}
    >
      {children}
    </table>
  );
}

/**
 * Pass `multiRow` and supply `Thr` rows directly when the columns need a
 * grouping band above them (e.g. UP / DOWN in the originality table).
 */
export function Thead({
  children,
  multiRow = false,
}: {
  children: ReactNode;
  multiRow?: boolean;
}) {
  return <thead>{multiRow ? children : <tr>{children}</tr>}</thead>;
}

export function Thr({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return <tr className={className}>{children}</tr>;
}

interface ThProps extends ThHTMLAttributes<HTMLTableCellElement> {
  numeric?: boolean;
  /** Pins this header cell when the table scrolls horizontally. */
  pinned?: boolean;
  /**
   * Turns the label into a sort control. `sortDirection` is null when the column is sortable but
   * not the one currently sorted on. Without these props the cell renders exactly as before, so
   * the tables that do not sort are unaffected.
   */
  onSort?: () => void;
  sortDirection?: "asc" | "desc" | null;
}

export function Th({
  numeric,
  pinned,
  onSort,
  sortDirection,
  className,
  children,
  ...rest
}: ThProps) {
  return (
    <th
      scope="col"
      // `aria-sort` belongs on the header cell, not the button inside it.
      aria-sort={
        onSort
          ? sortDirection === "asc"
            ? "ascending"
            : sortDirection === "desc"
              ? "descending"
              : "none"
          : undefined
      }
      className={cn(numeric && "num", !pinned && "dp-unpinned", className)}
      {...rest}
    >
      {onSort ? (
        <button type="button" onClick={onSort} className="ef-sort">
          {children}
          {/* Always drawn, dimmed when this is not the active column — a caret that only
              appears on hover leaves the affordance invisible on touch. */}
          <ChevronDownIcon
            width={12}
            height={12}
            strokeWidth={2.5}
            className={cn(
              "ef-icon",
              sortDirection === "asc" && "rotate-180",
              !sortDirection && "opacity-30",
            )}
          />
        </button>
      ) : (
        children
      )}
    </th>
  );
}

export function Tbody({ children }: { children: ReactNode }) {
  return <tbody>{children}</tbody>;
}

export function Tr({
  children,
  className,
  ref,
}: {
  children: ReactNode;
  className?: string;
  /** Used by the leaderboard to scroll a jumped-to rank into view. */
  ref?: Ref<HTMLTableRowElement>;
}) {
  return (
    <tr ref={ref} className={cn("group", className)}>
      {children}
    </tr>
  );
}

interface TdProps extends TdHTMLAttributes<HTMLTableCellElement> {
  numeric?: boolean;
  pinned?: boolean;
}

export function Td({ numeric, pinned, className, children, ...rest }: TdProps) {
  return (
    <td
      className={cn(numeric && "num", !pinned && "dp-unpinned", className)}
      {...rest}
    >
      {children}
    </td>
  );
}

export function TableSkeleton({
  rows = 8,
  columns = 6,
}: {
  rows?: number;
  columns?: number;
}) {
  return (
    <div className="divide-y divide-rule border-y border-rule" role="status" aria-label="Loading the table">
      {Array.from({ length: rows }).map((_, rowIndex) => (
        <div key={rowIndex} className="flex h-16 items-center gap-4 px-6">
          {Array.from({ length: columns }).map((_, columnIndex) => (
            <Skeleton
              key={columnIndex}
              className={columnIndex === 0 ? "flex-1" : "w-20"}
              height={12}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

/** Row count / filter controls above a table. */
export function TableToolbar({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={cn("dp-table-tools", className)}>{children}</div>;
}
