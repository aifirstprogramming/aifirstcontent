/**
 * Classify a scrape: compare what was mined from the manuscripts with what the
 * pack ships, and decide what --write may apply.
 *
 * Pure -- no file access -- so the rules can be tested on synthetic input. Only
 * the `plan` is ever applied; every other class is reported for a human.
 */

import { createHash } from "node:crypto";
import type { Classification } from "./apply";
import { codeKey, promptKey } from "./docx";
import { looksLikeInstruction, looksLikeOutput, type MinedExample } from "./mine";

export interface ShippedStep {
  id: string;
  prompt: string;
  response: string;
  chapter: number;
  exampleId: string;
  title: string;
  status?: string;
  /** False when the book prints no prompt for it; see RawExample.bookPrompt. */
  bookPrompt?: false;
  /** A deliberate difference from the book's code; see BookCode. */
  bookCode?: { sha256: string; reason: string };
}

/** The hash a BookCode records: of the book's listing after codeKey normalization. */
export function bookCodeSha256(code: string): string {
  return createHash("sha256").update(codeKey(code)).digest("hex");
}

// --- similarity ------------------------------------------------------------

/** Enough code that an exact match is unlikely to be a coincidence. */
export function substantial(code: string): boolean {
  const lines = code.split("\n").filter((l) => l.trim() !== "");
  return lines.length >= 2 && code.replace(/\s/g, "").length >= 40;
}

/** Jaccard overlap of significant words. */
function overlap(a: string, b: string): number {
  const words = (s: string) =>
    new Set(
      promptKey(s)
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length > 3),
    );
  const wa = words(a);
  const wb = words(b);
  if (wa.size === 0 || wb.size === 0) return 0;
  let shared = 0;
  for (const w of wa) if (wb.has(w)) shared++;
  // Jaccard, not min-size: "Write a Hello World app" and "Write a program that
  // says hello three times" share two words and would otherwise look alike.
  return shared / (wa.size + wb.size - shared);
}

/** Fraction of shared non-blank code lines. */
function lineOverlap(a: string, b: string): number {
  const lines = (s: string) =>
    new Set(
      codeKey(s)
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean),
    );
  const la = lines(a);
  const lb = lines(b);
  if (la.size === 0 || lb.size === 0) return 0;
  let shared = 0;
  for (const l of la) if (lb.has(l)) shared++;
  return shared / Math.min(la.size, lb.size);
}

/** Human-readable summary of how two code blocks differ. */
function describeDiff(ours: string, theirs: string): string {
  const a = codeKey(ours).split("\n");
  const b = codeKey(theirs).split("\n");
  const nonBlank = (x: string[]) => x.filter((l) => l.trim() !== "").join("\n");
  if (nonBlank(a) === nonBlank(b)) {
    const d = b.filter((l) => !l.trim()).length - a.filter((l) => !l.trim()).length;
    const n = Math.abs(d);
    return d > 0
      ? `ours is missing ${n} blank line${n === 1 ? "" : "s"}`
      : `ours has ${n} extra blank line${n === 1 ? "" : "s"}`;
  }
  return `code changed (${a.length} lines ours, ${b.length} theirs)`;
}

/**
 * Pair revised exercises — prompt reworded *and* code changed — globally.
 *
 * Greedy over the best-scoring pairs rather than first-come, because an earlier
 * example would otherwise claim a mined match that suits a later one better.
 */
function assignRevisions(
  unmatched: ShippedStep[],
  mined: MinedExample[],
  minedIsShipped: (m: MinedExample) => boolean,
): Map<string, MinedExample> {
  const free = mined.filter((m) => m.response && !minedIsShipped(m));
  const pairs: { id: string; mined: MinedExample; score: number }[] = [];
  for (const st of unmatched) {
    for (const m of free) {
      // A revision rewords the prompt but keeps most of the code, so require both.
      if (lineOverlap(st.response, m.response!) < 0.4) continue;
      const score = overlap(st.prompt, m.prompt);
      // Deliberately high: a weak match pairs unrelated exercises, and a wrong
      // pairing costs more than reporting one extra new example.
      if (score < 0.5) continue;
      pairs.push({ id: st.id, mined: m, score });
    }
  }
  pairs.sort((a, b) => b.score - a.score);

  const out = new Map<string, MinedExample>();
  const used = new Set<MinedExample>();
  for (const p of pairs) {
    if (out.has(p.id) || used.has(p.mined)) continue;
    out.set(p.id, p.mined);
    used.add(p.mined);
  }
  return out;
}


/**
 * Is the book's listing only part of our code, or too small to judge?
 *
 * Drift replaces our code with the book's, so it must compare like with like.
 * Chapter 10 shows a 7-line excerpt of a 222-line program; reported as drift, a
 * --write would have replaced the program with the excerpt. A real rewrite that
 * halves an exercise is rare, and is still reported for a human to apply. Returns a description
 * when the comparison should be reported but not applied, otherwise null.
 */
export function excerptOf(ours: string, book: string): string | null {
  const count = (s: string) => codeKey(s).split("\n").filter((l) => l.trim() !== "").length;
  const a = count(ours);
  const b = count(book);
  if (substantial(ours) !== substantial(book)) {
    return `too small to compare (${a} lines ours, ${b} in the book)`;
  }
  // Less than half our size is never applied, whatever it shares with ours: the
  // Chapter 9 fox listing is one class reformatted out of a multi-file program, so
  // line overlap alone could not recognise it as an excerpt.
  if (b * 2 < a) {
    const shared = Math.round(lineOverlap(ours, book) * 100);
    return `the book shows ${b} lines against our ${a} (${shared}% of its lines in ours)`;
  }
  return null;
}

export function emptyCounts(): Counts {
  return { drift: 0, reworded: 0, revised: 0, unmined: 0, absent: 0, added: 0, retiredInBook: 0, outputLike: 0, excerpt: 0 };
}

// --- classify one book -----------------------------------------------------

export interface Counts {
  drift: number;
  reworded: number;
  revised: number;
  unmined: number;
  absent: number;
  added: number;
  /** Report-only: retired in the pack, but the prompt is still printed in the book. */
  retiredInBook: number;
  /** Report-only: a shipped response that reads like program output. */
  outputLike: number;
  /** Report-only: the book shows only part of the shipped code, or too little to compare. */
  excerpt: number;
}

export interface Report {
  lines: string[];
  plan: Classification;
  counts: Counts;
  perChapter: Map<number, { total: number; withCode: number }>;
  minedCount: number;
  shippedCount: number;
}

export interface ClassifyInput {
  mined: MinedExample[];
  shipped: ShippedStep[];
  /** promptKey() of every paragraph of the manuscripts, for telling absence from a missed extraction. */
  fullText: string;
  /** Chapters the pack has, so a caption number it lacks is skipped, never invented. */
  chaptersInBook: Set<number>;
  detailNew?: boolean;
}

export function classify({ mined, shipped, fullText, chaptersInBook, detailNew = false }: ClassifyInput): Report {
  const byPrompt = new Map<string, MinedExample>();
  for (const m of mined) if (!byPrompt.has(promptKey(m.prompt))) byPrompt.set(promptKey(m.prompt), m);
  const byCode = new Map<string, MinedExample>();
  for (const m of mined) if (m.response && !byCode.has(codeKey(m.response))) byCode.set(codeKey(m.response), m);

  const shippedPromptKeys = new Set(shipped.map((s) => promptKey(s.prompt)));
  const revisions = assignRevisions(
    shipped.filter((s) => !byPrompt.has(promptKey(s.prompt)) && s.status !== "retired"),
    mined,
    (m) => shippedPromptKeys.has(promptKey(m.prompt)),
  );

  const lines: string[] = [];
  const plan: Classification = { drift: [], reworded: [], retire: [], add: [] };
  const counts = emptyCounts();
  const claimed = new Set<string>();

  const activePromptKeys = new Set(shipped.filter((s) => s.status !== "retired").map((s) => promptKey(s.prompt)));

  for (const st of shipped) {
    // Already retired: its prompt still accounts for a mined example so it is not
    // re-imported as new. But a retired step whose prompt is still printed is a
    // book section with no exercise (py-2-13 and java-7-01 were), so it is reported
    // -- never acted on: restoring it means authoring a correct response.
    if (st.status === "retired") {
      const key = promptKey(st.prompt);
      claimed.add(key);
      if (!activePromptKeys.has(key) && fullText.includes(key)) {
        counts.retiredInBook++;
        lines.push(`  retired-in-book ${st.id.padEnd(12)} retired, but the book still prints its prompt — "${st.title}"`);
        if (looksLikeOutput(st.response)) lines.push(`             its response reads like program output, not code`);
      }
      continue;
    }

    // A transcript stored as code runs as nothing useful and teaches nothing.
    if (looksLikeOutput(st.response)) {
      counts.outputLike++;
      lines.push(`  output?  ${st.id.padEnd(12)} response reads like program output, not code`);
    }

    const key = promptKey(st.prompt);
    const m = byPrompt.get(key);

    if (m) {
      claimed.add(key);
      if (m.chapter !== st.chapter && m.chapter !== 0) {
        lines.push(`  moved    ${st.id.padEnd(12)} chapter ${st.chapter} -> ${m.chapter}`);
      }
      if (!m.response) {
        lines.push(
          m.caption
            ? `  no-code  ${st.id.padEnd(12)} prompt found; the book shows a plan or file tree, not the code`
            : `  no-code  ${st.id.padEnd(12)} prompt found but no listing (screenshot?)`,
        );
        continue;
      }
      if (codeKey(m.response) !== codeKey(st.response)) {
        const partial = excerptOf(st.response, m.response);
        if (partial) {
          counts.excerpt++;
          lines.push(`  excerpt  ${st.id.padEnd(12)} ${partial}; not applied`);
          continue;
        }
        if (st.bookCode && st.bookCode.sha256 === bookCodeSha256(m.response)) {
          lines.push(`  kept     ${st.id.padEnd(12)} differs from the book on purpose (bookCode): ${st.bookCode.reason}`);
          continue;
        }
        counts.drift++;
        plan.drift.push({ id: st.id, response: m.response });
        lines.push(`  drift    ${st.id.padEnd(12)} ${describeDiff(st.response, m.response)}`);
        if (st.bookCode) lines.push(`             the book's listing changed since bookCode was recorded; review before --write`);
      }
      continue;
    }

    // Code identical, prompt rewritten.
    const sameCode = byCode.get(codeKey(st.response));
    if (sameCode && substantial(st.response) && overlap(st.prompt, sameCode.prompt) >= 0.4) {
      claimed.add(promptKey(sameCode.prompt));
      counts.reworded++;
      plan.reworded.push({ id: st.id, prompt: sameCode.prompt });
      lines.push(`  reworded ${st.id.padEnd(12)} code unchanged, prompt rewritten`);
      lines.push(`             ours : ${st.prompt.slice(0, 66)}`);
      lines.push(`             book : ${sameCode.prompt.slice(0, 66)}`);
      continue;
    }

    // Both changed. Only ever a fuzzy guess, so the change is never applied to the
    // shipped exercise: pairing two exercises wrongly would overwrite a good one.
    //
    // Deliberately *not* claimed, though. Treating the manuscript's version as
    // accounted for is what hid the book's rocket countdown: it was paired with
    // "counts from 1 to 5", so it never appeared as new and never made it into the
    // pack at all. A guess that suppresses real content is worse than a duplicate a
    // human can see, so the manuscript's version is imported as a draft alongside
    // the existing exercise and one of the two is chosen by hand.
    const revised = revisions.get(st.id);
    if (revised) {
      counts.revised++;
      lines.push(`  revised  ${st.id.padEnd(12)} prompt and code both changed — keep one`);
      lines.push(`             ours : ${st.prompt.slice(0, 66)}`);
      lines.push(`             book : ${revised.prompt.slice(0, 66)}`);
      lines.push(`             the book's version imports as a draft; retire whichever you don't want`);
      continue;
    }

    // An extraction gap must never be mistaken for a deletion.
    if (fullText.includes(promptKey(st.prompt))) {
      counts.unmined++;
      lines.push(`  unmined  ${st.id.padEnd(12)} in the text but not extracted — "${st.title}"`);
      // py-3-12 and py-7-05 shipped a line of program output as their prompt. The
      // miner rightly no longer pairs it with a listing, which lands them here.
      if (!looksLikeInstruction(st.prompt)) {
        lines.push(`             its prompt does not read like an instruction — program output?`);
      }
      continue;
    }

    // The book prints this exercise's listing but no prompt, so its prompt was
    // written for the tool and can never be found in the text. Not a deletion.
    if (st.bookPrompt === false) {
      lines.push(`  no-prompt ${st.id.padEnd(11)} the book prints no prompt for it (bookPrompt: false); kept`);
      continue;
    }

    counts.absent++;
    plan.retire.push(st.id);
    lines.push(`  absent   ${st.id.padEnd(12)} not in the manuscripts — retiring "${st.title}"`);
  }

  // Everything mined that the pack doesn't already account for.
  //
  // Deduplicated by prompt: a couple of Java prompts are re-used verbatim later in
  // the book with different code. Importing both would make one of them report
  // drift against the other's code on every subsequent run, so the first wins and
  // the repeat is reported.
  const suspects: MinedExample[] = [];
  const seenFresh = new Set<string>();
  const duplicates: MinedExample[] = [];
  const fresh: MinedExample[] = [];
  for (const m of mined) {
    if (!m.response || claimed.has(promptKey(m.prompt))) continue;
    const key = promptKey(m.prompt);
    if (seenFresh.has(key)) {
      duplicates.push(m);
      continue;
    }
    seenFresh.add(key);
    fresh.push(m);
  }

  const perChapter = new Map<number, { total: number; withCode: number }>();
  for (const m of mined) {
    const e = perChapter.get(m.chapter) ?? { total: 0, withCode: 0 };
    e.total++;
    if (m.response) e.withCode++;
    perChapter.set(m.chapter, e);
  }

  const freshByChapter = new Map<number, MinedExample[]>();
  for (const f of fresh) freshByChapter.set(f.chapter, [...(freshByChapter.get(f.chapter) ?? []), f]);

  for (const d of duplicates) {
    lines.push(`  dupe     ch${String(d.chapter).padEnd(3)}         prompt re-used verbatim; importing the first only`);
    lines.push(`             ${d.prompt.slice(0, 66)}`);
  }

  lines.push("");
  lines.push(`  new      ${fresh.length} example(s) to import as drafts:`);
  for (const c of [...freshByChapter.keys()].sort((a, b) => a - b)) {
    const list = freshByChapter.get(c)!;
    if (!chaptersInBook.has(c)) {
      // Never invent a chapter: a caption number we can't place is a content
      // question, not something to guess at.
      lines.push(
        `             ch${String(c).padEnd(3)} ${String(list.length).padStart(3)}   SKIPPED — no chapter ${c} in the pack`,
      );
      continue;
    }
    const kinds = new Map<string, number>();
    for (const f of list) kinds.set(f.kind, (kinds.get(f.kind) ?? 0) + 1);
    lines.push(
      `             ch${String(c).padEnd(3)} ${String(list.length).padStart(3)}   ` +
        [...kinds.entries()].map(([k, n]) => `${n} ${k}`).join(", "),
    );
    for (const f of list) {
      counts.added++;
      plan.add.push({
        chapter: c,
        example: {
          title: f.suggestedTitle || f.prompt.slice(0, 60),
          kind: f.kind,
          status: "draft",
          prompt: f.prompt,
          response: f.response!,
        },
      });
      if (!looksLikeInstruction(f.prompt) || looksLikeOutput(f.response!)) suspects.push(f);
      if (detailNew) lines.push(`                    [${f.kind}] ${f.prompt.slice(0, 84)}`);
    }
  }

  if (suspects.length > 0) {
    lines.push("");
    lines.push(
      `  suspect  ${suspects.length} imported example(s) whose prompt is not an instruction, or whose code reads like output — worth a look:`,
    );
    for (const s of suspects) lines.push(`             ch${s.chapter}  ${s.prompt.slice(0, 70)}`);
  }

  return { lines, plan, counts, perChapter, minedCount: mined.length, shippedCount: shipped.length };
}
