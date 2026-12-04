// Common bill names and the type they usually are, for suggestions while typing a name.

export const KNOWN = [
  ['Netflix', 'subscription'], ['Spotify', 'subscription'], ['Hulu', 'subscription'], ['Disney+', 'subscription'],
  ['Max', 'subscription'], ['YouTube Premium', 'subscription'], ['YouTube TV', 'subscription'], ['Apple Music', 'subscription'],
  ['Apple TV+', 'subscription'], ['iCloud+', 'subscription'], ['Amazon Prime', 'subscription'], ['Paramount+', 'subscription'],
  ['Peacock', 'subscription'], ['ChatGPT Plus', 'subscription'], ['Xbox Game Pass', 'subscription'], ['PlayStation Plus', 'subscription'],
  ['Audible', 'subscription'], ['Gym', 'subscription'], ['Planet Fitness', 'subscription'], ['Robinhood Gold', 'subscription'],
  ['Affirm', 'bnpl'], ['Klarna', 'bnpl'], ['Afterpay', 'bnpl'], ['Zip', 'bnpl'], ['Sezzle', 'bnpl'], ['PayPal Pay in 4', 'bnpl'],
  ['Rent', 'housing'], ['Mortgage', 'housing'], ['HOA', 'housing'],
  ['Electric', 'bill'], ['Water', 'bill'], ['Gas bill', 'bill'], ['Internet', 'bill'], ['Phone', 'bill'],
  ['Car insurance', 'bill'], ['Renters insurance', 'bill'], ['Health insurance', 'bill'], ['Life insurance', 'bill'],
  ['Car payment', 'loan'], ['Student loan', 'loan'], ['Personal loan', 'loan'],
  ['Chase', 'credit'], ['Discover', 'credit'], ['Capital One', 'credit'], ['American Express', 'credit'], ['Citi', 'credit'],
  ['Robinhood Gold Card', 'credit'], ['Apple Card', 'credit'], ['Wells Fargo', 'credit'], ['Bank of America', 'credit'],
  ['Roth IRA', 'roth'], ['Emergency fund', 'savings'], ['High-yield savings', 'savings'], ['Robinhood buying power', 'savings'],
];

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9+]+/g, ' ').trim();

// Up to `limit` known names that match what has been typed so far.
export function suggestNames(text, limit = 4) {
  const q = norm(text);
  if (!q) return [];
  const starts = [];
  const contains = [];
  for (const [name, type] of KNOWN) {
    const n = norm(name);
    if (n === q) continue;
    if (n.startsWith(q) || n.split(' ').some((w) => w.startsWith(q))) starts.push({ name, type });
    else if (n.includes(q)) contains.push({ name, type });
  }
  return [...starts, ...contains].slice(0, limit);
}

// The usual type for a name, if it matches a known one. "Affirm TV" matches Affirm.
export function guessType(text) {
  const q = norm(text);
  if (!q) return null;
  let best = null;
  for (const [name, type] of KNOWN) {
    const n = norm(name);
    if ((q === n || q.startsWith(`${n} `)) && (!best || n.length > best.n.length)) best = { n, type };
  }
  return best ? best.type : null;
}
