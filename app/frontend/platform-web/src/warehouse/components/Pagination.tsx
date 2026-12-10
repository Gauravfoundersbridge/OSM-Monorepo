import { PAGE_SIZES } from './kit-utils';

export function Pagination({
  page,
  pageSize,
  total,
  onChange,
}: {
  page: number;
  pageSize: number;
  total: number;
  onChange: (page: number, pageSize: number) => void;
}): JSX.Element {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  const fmt = new Intl.NumberFormat('en-IN');
  return (
    <nav className="wms-pagination" aria-label="Pagination">
      <span className="wms-muted">
        {fmt.format(from)}–{fmt.format(to)} of {fmt.format(total)}
      </span>
      <label className="wms-muted">
        Rows{' '}
        <select value={pageSize} onChange={(e) => onChange(1, Number(e.target.value))}>
          {PAGE_SIZES.map((size) => (
            <option key={size} value={size}>
              {size}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="wms-btn"
        disabled={page <= 1}
        onClick={() => onChange(page - 1, pageSize)}
      >
        Previous
      </button>
      <span>
        Page {page} of {pages}
      </span>
      <button
        type="button"
        className="wms-btn"
        disabled={page >= pages}
        onClick={() => onChange(page + 1, pageSize)}
      >
        Next
      </button>
    </nav>
  );
}
