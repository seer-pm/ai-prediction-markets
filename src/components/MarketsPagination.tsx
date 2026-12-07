import { ChevronLeft, ChevronRight } from "@/lib/icons";
import ReactPaginate from "react-paginate";

// The winner's chips (.ef-chip, core.css): the current page takes the violet fill
const cell = "ef-chip dp-page";

function MarketsPagination({
  pageCount,
  handlePageClick,
  page,
}: {
  pageCount: number;
  handlePageClick: ({ selected }: { selected: number }) => void;
  page: number;
}) {
  return (
    <ReactPaginate
      breakLabel="…"
      nextLabel={<ChevronRight fill="currentColor" />}
      onPageChange={handlePageClick}
      forcePage={page - 1}
      pageCount={pageCount}
      previousLabel={<ChevronLeft fill="currentColor" />}
      renderOnZeroPageCount={null}
      className="dp-pager"
      activeClassName="is-active"
      pageClassName={cell}
      nextClassName={cell}
      previousClassName={cell}
      breakClassName="dp-page dp-page--break"
      disabledClassName="is-disabled"
    />
  );
}

export default MarketsPagination;
