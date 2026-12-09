#!/usr/bin/env bun
/**
 * Compare the book manuscripts against the content pack, and optionally apply.
 *
 * The books are the source of truth for the code a reader sees, but which
 * differences to accept is editorial, so this reports by default and only writes
 * when asked. What it will and will not apply automatically is documented in
 * scripts/lib/apply.ts — in short, it applies what it can be certain of and
 * reports the fuzzy cases for a human.
 *
 * Usage:
 *   bun scripts/scrape.ts                  report both books
 *   bun scripts/scrape.ts --book java      one book
 *   bun scripts/scrape.ts --new            list new examples individually
 *   bun scripts/scrape.ts --show <id>      shipped vs manuscript for one id
 *   bun scripts/scrape.ts --write          apply, then run `bun run ids`
 */

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { applyToBook, bookChapters } from "./lib/apply";
import { classify, emptyCounts, type Counts, type Report, type ShippedStep } from "./lib/classify";
import { codeKey, promptKey, readParagraphs } from "./lib/docx";
import { books, manuscriptFiles, mineBook, type BookConfig } from "./lib/mine";

const BOOKS_DIR = join(import.meta.dir, "..", "books");

function bookFile(tag: string): string {
  for (const name of readdirSync(BOOKS_DIR).filter((f) => f.endsWith(".json"))) {
    if (JSON.parse(readFileSync(join(BOOKS_DIR, name), "utf8")).tag === tag) return name;
  }
  throw new Error(`No book file with tag "${tag}"`);
}

function shippedSteps(filename: string): ShippedStep[] {
  const book = JSON.parse(readFileSync(join(BOOKS_DIR, filename), "utf8"));
  const out: ShippedStep[] = [];
  for (const section of book.sections ?? []) {
    for (const chapter of section.chapters ?? []) {
      const num = Number(/chapter\s+(\d+)/i.exec(chapter.title)?.[1] ?? 0);
      for (const ex of chapter.examples ?? []) {
        for (const st of ex.prompts ?? [ex]) {
          const resp = Array.isArray(st.response) ? st.response.join("\n") : (st.response ?? "");
          out.push({
            id: st.id ?? ex.id,
            prompt: st.prompt,
            response: resp,
            chapter: num,
            exampleId: ex.id,
            title: ex.title,
            status: ex.status,
            ...(ex.bookPrompt === false ? { bookPrompt: false as const } : {}),
            ...(st.bookCode ? { bookCode: st.bookCode } : {}),
          });
        }
      }
    }
  }
  return out;
}

function classifyBook(cfg: BookConfig, detailNew: boolean): Report {
  const filename = bookFile(cfg.tag);
  // Every word of the manuscripts, for telling absence apart from a missed
  // extraction.
  const fullText = promptKey(
    manuscriptFiles(cfg)
      .flatMap(({ path }) => readParagraphs(path).map((p) => p.text))
      .join("\n"),
  );
  return classify({
    mined: mineBook(cfg),
    shipped: shippedSteps(filename),
    fullText,
    chaptersInBook: bookChapters(BOOKS_DIR, filename),
    detailNew,
  });
}

// --- main ------------------------------------------------------------------

const argv = process.argv.slice(2);
const only = argv.includes("--book") ? argv[argv.indexOf("--book") + 1] : undefined;
const showId = argv.includes("--show") ? argv[argv.indexOf("--show") + 1] : undefined;
const detailNew = argv.includes("--new");
const write = argv.includes("--write");

const totals: Counts = emptyCounts();

// A missing or wrong manuscript path is a setup problem, not a crash: print what
// to do and stop, rather than a stack trace through the miner.
let configured: BookConfig[];
try {
  configured = books();
} catch (e) {
  console.error(`${(e as Error).message}`);
  process.exit(1);
}

for (const cfg of configured) {
  if (only && only !== cfg.tag) continue;
  const filename = bookFile(cfg.tag);

  if (showId) {
    const st = shippedSteps(filename).find((s) => s.id === showId);
    if (!st) continue;
    const m = mineBook(cfg).find((x) => promptKey(x.prompt) === promptKey(st.prompt));
    console.log(`--- ${showId} shipped ---\n${codeKey(st.response)}`);
    console.log(`\n--- ${showId} manuscript ---\n${m?.response ? codeKey(m.response) : "(not found)"}\n`);
    continue;
  }

  const report = classifyBook(cfg, detailNew);
  console.log("=".repeat(76));
  console.log(`${cfg.tag.toUpperCase()}  ${report.minedCount} mined, ${report.shippedCount} shipped steps`);
  console.log("=".repeat(76));
  console.log(
    "  " +
      [...report.perChapter.keys()]
        .sort((a, b) => a - b)
        .map((c) => `ch${c}:${report.perChapter.get(c)!.total}/${report.perChapter.get(c)!.withCode}`)
        .join("  ") +
      "   (mined/with-code)",
  );
  console.log();
  for (const l of report.lines) console.log(l);
  console.log();

  for (const k of Object.keys(totals) as (keyof Counts)[]) totals[k] += report.counts[k];

  if (write) {
    const notes = applyToBook(BOOKS_DIR, filename, report.plan);
    console.log(`  wrote ${filename}: ${notes.length} change(s)`);
    console.log();
  }
}

if (!showId) {
  console.log("=".repeat(76));
  console.log(
    `${totals.added} new, ${totals.drift} drifted, ${totals.reworded} reworded, ` +
      `${totals.revised} revised, ${totals.unmined} unmined, ${totals.absent} retired.`,
  );
  // Report-only classes: --write never acts on these.
  console.log(
    `Report only: ${totals.retiredInBook} retired-in-book, ${totals.outputLike} output-like, ` +
      `${totals.excerpt} excerpt.`,
  );
  console.log(
    write
      ? "Applied. Now run `bun run ids`, then `bun run check`."
      : "Nothing written. Re-run with --write to apply.",
  );
}
