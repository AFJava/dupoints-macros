// (Written with help from Claude, an LLM.)
// Search the menu items already loaded in the browser. Same rules the old
// /api/items?search= route used: every word must match the item name or the
// restaurant, near-misses are allowed for longer words, and names that start
// with the search come first.

const MAX_TERMS = 5;
const DEFAULT_LIMIT = 20;

// Number of single-letter edits (insert, delete, change) between two words.
function editDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = row;
  }
  return prev[b.length];
}

// Two neighboring letters swapped counts as one typo, not two.
function isSwap(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length - 1; i++) {
    if (a[i] !== b[i]) return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
  }
  return false;
}

// Does one search word match this item's (lowercased) text?
function termMatches(term, text) {
  if (text.includes(term)) return true;
  if (term.length < 5) return false; // short words must match exactly
  const maxEdits = term.length >= 9 ? 2 : 1;
  return text.split(/\s+/).some((w) => isSwap(w, term) || (Math.abs(w.length - term.length) <= maxEdits && editDistance(w, term) <= maxEdits));
}

export function searchItems(items, search, limit = DEFAULT_LIMIT) {
  const query = search.trim().toLowerCase();
  const terms = query.split(/\s+/).filter(Boolean).slice(0, MAX_TERMS);
  if (terms.length === 0) return [];

  const matches = [];
  for (const item of items) {
    const name = (item.name ?? "").toLowerCase();
    const text = `${name} ${(item.restaurant ?? "").toLowerCase()}`;
    if (terms.every((term) => termMatches(term, text))) {
      matches.push({ item, name, startsWith: name.startsWith(query) });
    }
  }

  matches.sort((a, b) => b.startsWith - a.startsWith || a.name.localeCompare(b.name));
  return matches.slice(0, limit).map((m) => m.item);
}
