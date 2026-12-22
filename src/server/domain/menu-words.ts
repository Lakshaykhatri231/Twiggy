/**
 * Matches how people say or spell Indian dish names ("chilly panner", "bhatoora", "vadapav")
 * to the words on the menu. Used by search and by the clarify router. It only widens what is
 * found: diet, allergen and budget checks still run on the real dish afterwards.
 */

/** Rough sound of a word, so common Hinglish spellings of the same word collapse together. */
export function soundKey(word: string): string {
  return word
    .toLowerCase()
    .replace(/[^a-z]/g, "")
    .replace(/ph/g, "f")
    .replace(/ck/g, "k")
    .replace(/c(?!h)/g, "k")
    .replace(/([kgcjtdbs])h+/g, "$1")
    .replace(/w/g, "v")
    .replace(/z/g, "j")
    .replace(/q/g, "k")
    .replace(/ee|ea|ii/g, "i")
    .replace(/oo|ou/g, "u")
    .replace(/ai|ei|ay/g, "e")
    .replace(/au|ow/g, "o")
    .replace(/y$/, "i")
    .replace(/(.)\1+/g, "$1");
}

/** True when a and b differ by at most one inserted, deleted or replaced letter. */
function withinOneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const [x, y] = [a.slice(i), b.slice(i)];
  return x.slice(1) === y.slice(1) || x === y.slice(1) || x.slice(1) === y;
}

const keyCache = new WeakMap<ReadonlySet<string>, [string, string][]>();
function keysOf(vocab: ReadonlySet<string>) {
  let k = keyCache.get(vocab);
  if (!k) {
    k = [...vocab].filter((w) => /^[a-z]{3,}$/.test(w)).map((w) => [w, soundKey(w)]);
    keyCache.set(vocab, k);
  }
  return k;
}

/** The menu word(s) a token most likely means, or [] when nothing is close. */
export function closestMenuWords(token: string, vocab: ReadonlySet<string>): string[] {
  if (vocab.has(token)) return [token];
  if (!/^[a-z]{4,}$/.test(token)) return [];
  const key = soundKey(token);
  const keys = keysOf(vocab);
  if (key.length >= 3) {
    const same = keys.find(([, k]) => k === key);
    if (same) return [same[0]];
  }
  // two menu words said as one: "vadapav", "pavbhaji"
  for (let i = 3; i <= token.length - 3; i++) {
    const [a, b] = [token.slice(0, i), token.slice(i)];
    if (vocab.has(a) && vocab.has(b)) return [a, b];
  }
  if (key.length >= 5) {
    const near = keys.find(([, k]) => k.length >= 5 && k[0] === key[0] && withinOneEdit(key, k));
    if (near) return [near[0]];
  }
  return [];
}
