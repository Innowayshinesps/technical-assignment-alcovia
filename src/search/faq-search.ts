import type { Faq } from "../domain/types.js";

/**
 * Small, deterministic, dependency-free FAQ retrieval: normalise -> tokenise -> canonicalise
 * synonyms -> IDF-weighted coverage of the query. A result is returned only if it explains
 * most of what the query asks about; otherwise we return nothing rather than a near miss.
 */

const STOP = new Set(
  ("a an the is are was were am do does did how what when where which who whom why can could would should " +
    "i my me we our us you your to of for in on at it its be and or if there this that with about please " +
    "give show want know say last during while still also just " +
    "tell get have has from by as any some will").split(" "),
);

/** Light suffix stripping so "sessions"/"rescheduled"/"rescheduling" meet. */
export function stem(w: string): string {
  let t = w;
  if (t.length > 5 && t.endsWith("ing")) t = t.slice(0, -3);
  else if (t.length > 4 && t.endsWith("ed")) t = t.slice(0, -2);
  else if (t.length > 4 && t.endsWith("es")) t = t.slice(0, -2);
  else if (t.length > 3 && t.endsWith("s") && !t.endsWith("ss")) t = t.slice(0, -1);
  if (t.length > 4 && t.endsWith("e")) t = t.slice(0, -1);
  return t;
}

/** Applied to query and FAQ text alike, so both sides map to the same canonical term. */
const SYNONYMS: Record<string, string> = {
  move: "reschedul", postpon: "reschedul", shift: "reschedul", rebook: "reschedul", rearrang: "reschedul",
  reimburs: "refund",
  cost: "fee", price: "fee", pricing: "fee", charg: "fee", tuition: "fee",
  pay: "payment", installment: "instalment",
  holiday: "break", vacation: "break",
  freez: "paus", suspend: "paus",
  duration: "long", length: "long",
  college: "university", admission: "university",
  talk: "contact", reach: "contact", message: "contact",
  see: "visibl", view: "visibl",
  private: "protect", privacy: "protect", confidential: "protect", secur: "protect",
  certification: "certificat",
  install: "download",
  timing: "hour",
  brother: "sibling", sister: "sibling",
  skip: "miss", absent: "miss",
};

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[’']/g, "")
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !STOP.has(w))
    .map((w) => {
      const s = stem(w);
      return SYNONYMS[s] ?? SYNONYMS[w] ?? s;
    });
}

const ANSWER_CREDIT = 0.7; // a term found only in the answer counts less than one in the question
const MIN_COVERAGE = 0.6;
const MAX_RESULTS = 3;

interface Doc {
  faq: Faq;
  q: Set<string>;
  a: Set<string>;
}

export function searchFaqs(query: string, faqs: readonly Faq[]): Faq[] {
  const terms = [...new Set(tokenize(query))];
  if (terms.length === 0 || faqs.length === 0) return [];

  const docs: Doc[] = faqs.map((faq) => ({
    faq,
    q: new Set(tokenize(faq.question)),
    a: new Set([...tokenize(faq.answer), ...tokenize(faq.category)]),
  }));

  const n = docs.length;
  const idf = (t: string): number | null => {
    const df = docs.filter((d) => d.q.has(t) || d.a.has(t)).length;
    return df === 0 ? null : Math.log(1 + (n - df + 0.5) / (df + 0.5));
  };
  const known = terms.map((t) => idf(t));
  const knownWeights = known.filter((x): x is number => x !== null);
  const typical = knownWeights.length ? knownWeights.reduce((x, y) => x + y, 0) / knownWeights.length : Math.log(1 + n);
  // A query term that appears nowhere in the FAQs still counts against coverage, at a typical weight.
  const weights = known.map((w) => w ?? typical);
  const totalWeight = weights.reduce((x, y) => x + y, 0);

  const scored = docs
    .map((d) => {
      let mass = 0;
      let inQuestion = 0;
      terms.forEach((t, i) => {
        if (d.q.has(t)) {
          mass += weights[i]!;
          inQuestion += 1;
        } else if (d.a.has(t)) {
          mass += weights[i]! * ANSWER_CREDIT;
        }
      });
      return { faq: d.faq, coverage: mass / totalWeight, inQuestion };
    })
    .filter((s) => s.coverage >= MIN_COVERAGE);

  scored.sort(
    (x, y) =>
      y.coverage - x.coverage ||
      y.inQuestion - x.inQuestion ||
      y.faq.updatedAt.localeCompare(x.faq.updatedAt) ||
      x.faq.id.localeCompare(y.faq.id),
  );
  const top = scored[0]?.coverage ?? 0;
  return scored.filter((s) => s.coverage >= top * 0.75).slice(0, MAX_RESULTS).map((s) => s.faq);
}
