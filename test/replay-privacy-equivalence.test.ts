import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import type { RawBook, RawExample, RawResponse } from "../src/types";
import { deriveReplay } from "../scripts/lib/import-showtail";
import { sanitizeShowtailReport } from "../scripts/lib/sanitize-showtail";
import { parseShowtailReport } from "../scripts/lib/showtail";

const root = join(import.meta.dir, "..");
const book = JSON.parse(
  readFileSync(join(root, "books", "ai-first-python-programming.json"), "utf8"),
) as RawBook;
const manifestPaths = [
  join(root, "replays", "python", "chapter-09", "retrofit-manifest.json"),
  join(root, "replays", "python", "chapter-10", "retrofit-manifest.json"),
];

function response(value: RawResponse | undefined): string {
  return Array.isArray(value) ? value.join("\n") : value ?? "";
}

function target(id: string): RawExample {
  for (const section of book.sections)
    for (const chapter of section.chapters)
      for (const example of chapter.examples)
        if (example.id === id) return example;
  throw new Error(`Missing ${id}`);
}

function sourceFiles(sourceRoot: string): Map<string, string> {
  const files = new Map<string, string>();
  const visit = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) visit(path);
      else files.set(relative(sourceRoot, path).replace(/\\/g, "/"), readFileSync(path, "utf8"));
    }
  };
  visit(sourceRoot);
  return files;
}

function normalizePrivateText(value: string): string {
  return value
    .replace(/[A-Za-z]:\\Users\\[^\\\s"'`]+\\savetheduckling/gi, "<workspace>")
    .replace(/\/Users\/[^/\s"'`]+\/savetheduckling/g, "<workspace>")
    .replace(/[A-Za-z]:\\Users\\[^\\\s"'`]+\\\.claude\\plans\\[^\s"'`]+/gi, "<captured-plan>")
    .replace(/\/Users\/[^/\s"'`]+\/\.claude\/plans\/[^\s"'`]+/g, "<captured-plan>")
    .replace(/[A-Za-z]:\\Users\\[^\\\s"'`]+/gi, "<author-home>")
    .replace(/\/Users\/[^/\s"'`]+/g, "<author-home>")
    .replace(/\bC--Users-[A-Za-z0-9._-]+/gi, "C--Users-author")
    .replace(/(^|\n)([dl-][rwx-]{9}\s+\d+\s+)[A-Za-z0-9._-]+(\s+\d+\s+)/g, "$1$2author$3");
}

function semantic(value: unknown): unknown {
  if (typeof value === "string") return normalizePrivateText(value);
  if (Array.isArray(value)) return value.map(semantic);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([key]) => key !== "source" && key !== "display" && key !== "portableCommand")
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => [key, semantic(item)]),
  );
}

// py-9-01 and py-10-01/02/03 were re-fingerprinted on 2026-12-05, after the author's
// environment (local tool versions, an unrelated agent memory, earlier plans) was
// removed from their captured narration. Nothing else about those replays changed.
// Re-fingerprinted again on 2026-12-09 (book run 6): plans and narration say "the
// project folder" instead of a literal `<workspace>`, py-9-02's screenshot cleanup
// runs as its own command, and py-9-01 no longer ships fox.png before py-9-02 draws it.
const expectedFingerprints: Record<string, string> = {
  "py-9-01": "a3d95c45a30305a9f00d14470805b6f235a79ec4c5a7a0fd0b8bf64055fd4dbb",
  "py-9-02": "a98ef8b56a9b52b524776b3b8ad5829fff7c9c3b011926b1290a9309e473230b",
  "py-9-03": "49d216cf20ef1a999d7315cc903e87ab545e03436c1681e5e2917389eb3d6ece",
  "py-10-01": "8abeef2f344cf81ed13041bc0c3a8c17917b7d13cbd8eeab829b7f41f3c4a844",
  "py-10-02": "d6af6b7baf09fc4baceac09ed7800ce12e649289c84fd95640e5bdd7d132c1f6",
  "py-10-03": "7fa8b3ea46c10999a620f8c2bee9da42555b693db6ef8d919586f419f29d2ed3",
};

function semanticFingerprint(example: RawExample): string {
  return createHash("sha256").update(JSON.stringify(semantic(example))).digest("hex");
}

describe("replay privacy sanitization", () => {
  test("preserves every learner-facing Python replay behavior", () => {
    let initialFiles: Map<string, string> | undefined;
    let initialExerciseId: string | undefined;
    for (const manifestPath of manifestPaths) {
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
        exercises: Array<{ id: string; bundle: string; entrypoint?: string }>;
      };
      for (const exercise of manifest.exercises) {
        const example = target(exercise.id);
        const exerciseRoot = join(dirname(manifestPath), exercise.bundle);
        const source = sourceFiles(join(exerciseRoot, "bundle", "source"));
        const rawReport = parseShowtailReport(
          JSON.parse(readFileSync(join(exerciseRoot, "bundle", "report.json"), "utf8")),
        );
        const sanitized = sanitizeShowtailReport(rawReport, [...source.keys()]);
        const reportText = `${JSON.stringify(sanitized, null, 2)}\n`;
        const derived = deriveReplay({
          report: sanitized,
          reportText,
          turnIndex: 0,
          sourceFiles: source,
          response: response(example.response),
          entrypoint: exercise.entrypoint,
          initialFiles,
          initialExerciseId,
          binaryFiles: example.scaffold?.files.filter(
            (file) => file.contentBase64 !== undefined,
          ),
        });
        expect(
          derived.diagnostics.filter((diagnostic) => diagnostic.severity === "error"),
          exercise.id,
        ).toEqual([]);
        expect(semantic(derived.replay), exercise.id).toEqual(semantic(example.replay));
        expect(derived.scaffold, exercise.id).toEqual(example.scaffold);
        initialFiles = source;
        initialExerciseId = exercise.id;
      }
    }
  });

  test("matches the pre-sanitization semantic fingerprints", () => {
    for (const [id, expected] of Object.entries(expectedFingerprints))
      expect(semanticFingerprint(target(id)), id).toBe(expected);
  });
});
