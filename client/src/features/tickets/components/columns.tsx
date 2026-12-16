import {
  createColumnHelper,
  rowPaginationFeature,
  rowSortingFeature,
  tableFeatures,
} from "@tanstack/react-table";
import type { TicketRow } from "../api/get-tickets";
import CategoryBadge from "./CategoryBadge";
import StatusBadge from "./StatusBadge";
import SubjectCell from "./SubjectCell";

/**
 * Which parts of TanStack Table this table switches on. v9 drops whatever is
 * not registered here out of the bundle, so the list is an opt-in rather than
 * documentation.
 *
 * `rowSortingFeature` brings the sorting state and the header APIs.
 * `sortedRowModel` is deliberately absent and `manualSorting` is set where the
 * table is built: Postgres does the sorting, and a client-side sorted row model
 * would quietly re-sort the page it was handed.
 *
 * `rowPaginationFeature` is the same arrangement one line down: it brings the
 * pagination state and the navigation APIs the footer reads, while
 * `paginatedRowModel` stays absent and `manualPagination` is set beside
 * `manualSorting`. The server already sliced the page; a paginated row model
 * here would slice the ten rows it was handed a second time.
 *
 * `columnMeta` types the extra field each column carries — v9 takes it per
 * table here rather than by declaration-merging a global interface, so one
 * table's meta cannot leak into another's.
 */
type TicketColumnMeta = {
  /**
   * How wide this column's placeholder bar is while the first page loads.
   *
   * It lives on the column rather than in the skeleton so the width sits beside
   * the thing it describes instead of in a second map keyed by column name.
   *
   * **It is not enforced.** `meta` is optional on a column def, so a column
   * added without one compiles clean — measured 2026-11-15: a sixth column with
   * no `meta` gave zero `tsc` errors. What saves it is the `?? "w-24"` fallback
   * in TicketsTable, and the cost of forgetting is one placeholder bar of the
   * wrong width, which is not worth a guard. The claim this comment used to
   * make — that a column "brings its own width" — was simply false.
   *
   * What *is* enforced is the **number** of bars: the skeleton loops
   * `table.getAllColumns()`, so it cannot disagree with the header.
   */
  skeletonWidth: string;
};

export const ticketTableFeatures = tableFeatures({
  rowSortingFeature,
  rowPaginationFeature,
  columnMeta: {} as TicketColumnMeta,
});

const columnHelper = createColumnHelper<typeof ticketTableFeatures, TicketRow>();

/**
 * One entry per column: what it is called, and how one ticket's value for it is
 * drawn. TicketsTable renders the header and the cells from this array and owns
 * no column knowledge of its own, which is what keeps the header count, the
 * skeleton's cell count and the empty row's `colSpan` from drifting apart —
 * they are all `ticketColumns.length` now.
 *
 * **Each column's id has to match a `TicketSortField` in
 * `core/schemas/tickets.ts`**, because `useTicketListQuery` sends the id of the
 * clicked column as `sortBy`. An id with no matching field does not throw: the
 * hook's `safeParse` refuses it and the click does nothing at all. What catches
 * that is a test rather than a type — *"asks the server for the column that was
 * clicked"* in TicketsTable.test.tsx, one case per column.
 *
 * `sortDescFirst` is the direction a first click picks. Newest-first is what a
 * date column is usually wanted for; a name or a subject reads forwards.
 */
export const ticketColumns = columnHelper.columns([
  columnHelper.accessor("subject", {
    meta: { skeletonWidth: "w-56" },
    header: "Subject",
    sortDescFirst: false,
    cell: ({ row }) => <SubjectCell ticket={row.original} />,
  }),
  // Two fields in one cell, and only the name is sortable — `senderEmail` is
  // not in TICKET_SORT_FIELDS, so this column sorts by what is printed on the
  // first line rather than by the address underneath it.
  columnHelper.accessor("senderName", {
    meta: { skeletonWidth: "w-40" },
    header: "Sender",
    sortDescFirst: false,
    cell: ({ row }) => (
      <>
        <span className="block">{row.original.senderName}</span>
        <span className="text-muted-foreground block text-sm">
          {row.original.senderEmail}
        </span>
      </>
    ),
  }),
  columnHelper.accessor("status", {
    meta: { skeletonWidth: "w-16" },
    header: "Status",
    sortDescFirst: false,
    cell: ({ row }) => <StatusBadge status={row.original.status} />,
  }),
  // The em dash for an unclassified ticket lives in `CategoryBadge` since
  // 2026-11-22, so this cell and the detail page cannot disagree about what
  // "nobody has classified this" looks like. The server sorts those rows to the
  // bottom whichever direction is asked for.
  columnHelper.accessor("category", {
    meta: { skeletonWidth: "w-28" },
    header: "Category",
    sortDescFirst: false,
    cell: ({ row }) => <CategoryBadge category={row.original.category} />,
  }),
  columnHelper.accessor("createdAt", {
    meta: { skeletonWidth: "w-20" },
    header: "Created",
    sortDescFirst: true,
    cell: ({ row }) => (
      <span className="tabular-nums">
        {new Date(row.original.createdAt).toLocaleDateString()}
      </span>
    ),
  }),
]);
