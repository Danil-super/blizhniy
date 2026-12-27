export function PublicSearchForm({ query, searchCity }: { query: string; searchCity?: string }) {
  return (
    <form action="/obyavleniya" method="get" role="search" aria-label="Поиск по площадке" className="mt-4 max-w-3xl sm:mt-5">
      {searchCity ? <input className="ym-disable-keys" type="hidden" name="city" value={searchCity} /> : null}
      <label htmlFor="public-search-query" className="mb-1.5 block text-sm font-semibold text-slate-800">Что ищете?</label>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
        <input id="public-search-query" type="search" name="q" defaultValue={query} maxLength={200}
          placeholder="Например, мебель" enterKeyHint="search"
          className="ym-disable-keys min-h-11 min-w-0 rounded-lg border border-slate-400 bg-white px-3 text-base text-slate-950 placeholder:text-slate-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700" />
        <button type="submit" className="min-h-11 rounded-lg bg-blue-700 px-4 text-sm font-bold text-white transition hover:bg-blue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700">Найти</button>
      </div>
    </form>
  );
}
