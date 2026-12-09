// Web grounding for Trido's agents: one Wikipedia request returns titles, short summaries,
// page links and a picture for each match. Called by the search_web site action.
//
// Wikipedia's Action API allows anonymous browser requests with origin=*. Only the search
// words are sent. Images come from upload.wikimedia.org (Wikimedia Commons files, each with
// its own free licence on the linked page).

const LANGS = ["id", "en"];

/**
 * Search one Wikipedia.
 *
 * :param lang: "id" or "en".
 * :param query: The search words.
 * :param limit: How many pages to return.
 * :param fetchImpl: fetch, replaceable in tests.
 * :return: The matching pages, best first.
 */
export async function searchWikipedia(lang, query, limit = 4, fetchImpl = fetch) {
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    origin: "*",
    redirects: "1",
    generator: "search",
    gsrsearch: query,
    gsrlimit: String(limit),
    prop: "extracts|pageimages|info",
    exintro: "1",
    explaintext: "1",
    exsentences: "4",
    exlimit: "max",
    piprop: "thumbnail",
    pithumbsize: "800",
    pilimit: "max",
    inprop: "url",
  });
  const response = await fetchImpl(`https://${lang}.wikipedia.org/w/api.php?${params}`);
  if (!response.ok) {
    throw new Error(`Wikipedia (${lang}) answered ${response.status}.`);
  }
  const data = await response.json();
  const pages = (data && data.query && data.query.pages) || [];
  return pages
    .filter(page => page && !page.missing && page.extract)
    .sort((a, b) => (a.index || 0) - (b.index || 0))
    .map(page => ({
      title: plainText(page.title, 160),
      summary: plainText(page.extract, 700),
      url: page.fullurl || `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, "_"))}`,
      site: `${lang}.wikipedia.org`,
      image: page.thumbnail && page.thumbnail.source
        ? { url: page.thumbnail.source, width: page.thumbnail.width, height: page.thumbnail.height }
        : undefined,
    }));
}

/**
 * Reduce text from the web to plain text: no tags, no control characters, one line, a length cap.
 * It is data for the model to read, never markup for the page.
 *
 * :param value: Text from a search result.
 * :param max: The most characters to keep.
 * :return: The cleaned text.
 */
export function plainText(value, max) {
  return String(value ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/**
 * Search Indonesian Wikipedia first, then English when it has too little.
 *
 * :param query: The search words.
 * :param language: "id" (default) or "en" to search English first.
 * :param limit: Pages wanted.
 * :param fetchImpl: fetch, replaceable in tests.
 * :return: {query, results}; results are numbered from 1 for citing.
 */
export async function searchWeb(query, language = "id", limit = 4, fetchImpl = fetch) {
  const order = language === "en" ? ["en", "id"] : LANGS;
  let results = [];
  for (const lang of order) {
    const found = await searchWikipedia(lang, query, limit, fetchImpl);
    results = results.concat(found);
    if (results.length >= 2) break;
  }
  results = results.slice(0, limit).map((r, i) => ({ n: i + 1, ...r }));
  return { query, results };
}
