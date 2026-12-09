// Trido's teaching knowledge base: a small keyword search over kb.json.
// Shared by site-actions.js (Trido's own page) and bridge/bridge-actions.js (other agent
// sites), so both answer from the same entries. No page state, no network beyond kb.json.

const KB_URL = new URL("./kb.json", import.meta.url).href;

/** Words that carry no meaning for the search, in Indonesian and English. */
const STOP = new Set([
  "dan", "yang", "di", "ke", "dari", "untuk", "dengan", "pada", "atau", "ini", "itu", "cara",
  "apa", "bagaimana", "saya", "kami", "murid", "siswa", "kelas", "the", "a", "an", "of", "for",
  "to", "in", "and", "or", "how", "what", "is", "are", "tips", "buat", "buatkan", "tolong",
]);

/** The topics an entry can have, for the action's enum. */
export const TOPICS = ["kurikulum", "pedagogi", "asesmen", "inklusi", "mata pelajaran", "trido"];

let cache = null;

/**
 * Load the knowledge base once per page.
 *
 * :return: A promise of the parsed kb.json.
 */
export async function loadKnowledge() {
  if (!cache) {
    cache = fetch(KB_URL).then((response) => {
      if (!response.ok) {
        throw new Error(`Knowledge base answered ${response.status}.`);
      }
      return response.json();
    }).catch((error) => {
      cache = null;
      throw error;
    });
  }
  return cache;
}

/**
 * Split text into lowercase search words.
 *
 * :param text: Any text.
 * :return: The words, without stop words and one-letter words.
 */
export function words(text) {
  return String(text || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 1 && !STOP.has(word));
}

/**
 * Score one entry against the query words: tags count most, then the title, then the body.
 * A word also matches the start of a longer word, so "diferensiasi" finds "berdiferensiasi"
 * only when written in full, and "kuis" matches "kuis".
 *
 * :param entry: A knowledge entry.
 * :param query: The query words.
 * :return: The score, 0 when nothing matches.
 */
export function scoreEntry(entry, query) {
  const tagWords = words((entry.tags || []).join(" "));
  const titleWords = words(entry.title);
  const bodyWords = words(entry.body);
  const hit = (list, word) => list.some((candidate) => candidate === word || (word.length >= 4 && candidate.includes(word)));
  let score = 0;
  for (const word of query) {
    if (hit(tagWords, word)) score += 3;
    if (hit(titleWords, word)) score += 2;
    if (hit(bodyWords, word)) score += 1;
  }
  return score;
}

/**
 * Search the knowledge base.
 *
 * :param kb: The parsed kb.json.
 * :param query: What to look for, in plain words.
 * :param topic: Optional topic filter, one of TOPICS.
 * :param limit: How many entries to return, 1 to 6.
 * :return: The matching entries with their source, best first, or a note when none match.
 */
export function searchEntries(kb, query, topic, limit) {
  const queryWords = words(query);
  const max = Math.min(Math.max(Number(limit) || 3, 1), 6);
  const pool = (kb.entries || []).filter((entry) => !topic || entry.topic === topic);
  const ranked = pool
    .map((entry) => ({ entry, score: scoreEntry(entry, queryWords) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, max);
  return {
    query: String(query || ""),
    topic: topic || null,
    found: ranked.length,
    entries: ranked.map(({ entry }) => ({
      id: entry.id,
      topic: entry.topic,
      title: entry.title,
      text: entry.body,
      source: entry.source,
    })),
    note: ranked.length
      ? "Answer from these entries and name their source. They summarise; the teacher can check the source."
      : "Nothing in Trido's knowledge base matches. Say so; do not invent curriculum rules or sources.",
    topics: TOPICS,
  };
}

/**
 * Load the knowledge base and search it.
 *
 * :param query: What to look for.
 * :param topic: Optional topic filter.
 * :param limit: How many entries to return.
 * :return: A promise of the search result.
 */
export async function searchKnowledge(query, topic, limit) {
  const kb = await loadKnowledge();
  return searchEntries(kb, query, topic, limit);
}
