export interface HistoryFilterValues {
  q: string;
  status: string;
  result: string;
  from: string;
  to: string;
}

interface HistoryFiltersProps {
  values: HistoryFilterValues;
  hasFilters: boolean;
  resultCount: number;
  onChange: (next: Partial<HistoryFilterValues>) => void;
  onClear: () => void;
}

/** URL-backed controls for the saved layouts already loaded by My History. */
export function HistoryFilters({ values, hasFilters, resultCount, onChange, onClear }: HistoryFiltersProps) {
  return (
    <form className="hs-filters" aria-label="History filters" onSubmit={(event) => event.preventDefault()}>
      <label className="hs-filter-search">
        Search
        <input
          type="search"
          value={values.q}
          onChange={(event) => onChange({ q: event.target.value })}
          placeholder="Drawing, revision, specification or inspector"
          aria-label="Search inspection history"
          autoComplete="off"
        />
      </label>
      <label>
        Status
        <select value={values.status} onChange={(event) => onChange({ status: event.target.value })} aria-label="Filter by layout status">
          <option value="all">All statuses</option>
          <option value="draft">Draft</option>
          <option value="released">Released</option>
        </select>
      </label>
      <label>
        Result
        <select value={values.result} onChange={(event) => onChange({ result: event.target.value })} aria-label="Filter by inspection result">
          <option value="all">All results</option>
          <option value="pass">All characteristics pass</option>
          <option value="fail">Has a failure</option>
          <option value="pending">Has unmeasured characteristics</option>
          <option value="review">Needs review</option>
        </select>
      </label>
      <label>
        From
        <input type="date" value={values.from} onChange={(event) => onChange({ from: event.target.value })} aria-label="History from date" />
      </label>
      <label>
        To
        <input type="date" value={values.to} onChange={(event) => onChange({ to: event.target.value })} aria-label="History to date" />
      </label>
      <div className="hs-filter-end">
        <span>{resultCount} {resultCount === 1 ? "layout" : "layouts"} in view</span>
        <button type="button" className="btn sm" onClick={onClear} disabled={!hasFilters}>Clear filters</button>
      </div>
    </form>
  );
}
