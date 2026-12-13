import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import Ajv from "ajv";
import {
  bookIdFromFilename,
  chapterNumberFromTitle,
  languageFromFilename,
  loadFromDirectory,
  loadFromRaw,
  normalizeExecution,
  normalizeResponse,
} from "../src/loader";
import type { Dependency, RawBook } from "../src/types";

const BOOKS = join(import.meta.dir, "..", "books");
const content = loadFromDirectory(BOOKS);

describe("normalizeResponse", () => {
  it("joins arrays with newlines, matching the extension's behavior", () => {
    expect(normalizeResponse(["a", "b", "c"])).toBe("a\nb\nc");
  });

  it("passes strings through untouched", () => {
    expect(normalizeResponse('print("Hello, World!")')).toBe('print("Hello, World!")');
  });

  it("preserves blank lines inside an array", () => {
    expect(normalizeResponse(["a", "", "b"])).toBe("a\n\nb");
  });

  it("treats a missing response as empty rather than throwing", () => {
    expect(normalizeResponse(undefined)).toBe("");
  });
});

describe("filename derivation", () => {
  it("derives language from the filename", () => {
    expect(languageFromFilename("ai-first-python-programming.json")).toBe("python");
    expect(languageFromFilename("ai-first-java-programming.json")).toBe("java");
    expect(languageFromFilename("ai-first-rust-programming.json")).toBeUndefined();
  });

  it("derives a book id by stripping the extension", () => {
    expect(bookIdFromFilename("/x/y/ai-first-java-programming.json")).toBe("ai-first-java-programming");
  });
});

describe("chapterNumberFromTitle", () => {
  it("parses the leading chapter number", () => {
    expect(chapterNumberFromTitle("Chapter 12: Project: Mobile Voice Journal")).toBe(12);
    expect(chapterNumberFromTitle("Chapter 1: Getting Started with Python")).toBe(1);
  });
});

describe("normalizeExecution", () => {
  it("runs ordinary programs but only compiles reusable Java classes", () => {
    expect(normalizeExecution(undefined, "program", "python", "print('ok')", undefined)).toEqual({
      mode: "run",
      launch: { surface: "terminal" },
    });
    expect(normalizeExecution(undefined, "class", "java", "class Thermostat {}", undefined)).toEqual({
      mode: "compile",
    });
  });

  it("keeps older scaffold execution metadata readable", () => {
    expect(normalizeExecution(undefined, "class", "java", "class Thermostat {}", {
      files: [],
      commands: [["mvn", "compile"]],
      outcome: "compile",
    } as never)).toEqual({
      mode: "compile",
      commands: [["mvn", "compile"]],
    });
  });
});

describe("loading the real books", () => {
  it("loads both books", () => {
    expect(content.books.map((b) => b.id).sort()).toEqual([
      "ai-first-java-programming",
      "ai-first-python-programming",
    ]);
  });

  it("loads every published example and step", () => {
    // Published only: drafts awaiting an explanation and a proving run, and
    // retired examples the books no longer contain, are filtered out.
    expect(content.examples).toHaveLength(175);
    expect(content.steps).toHaveLength(184);
  });

  it("hides drafts and retired examples unless asked", () => {
    const all = loadFromDirectory(BOOKS, { includeUnpublished: true });
    expect(all.examples.length).toBeGreaterThan(content.examples.length);
    // Nothing unpublished may leak into the default view, since a draft has not
    // been proved to run and a retired example is not in the book.
    expect(content.examples.every((e) => e.status === undefined)).toBe(true);
    expect(all.examples.some((e) => e.status !== undefined)).toBe(true);
    expect(all.examples.some((e) => e.status === "retired")).toBe(true);
  });

  it("gives single-prompt examples a step whose id equals the example id", () => {
    for (const ex of content.examples.filter((e) => !e.multiStep)) {
      expect(ex.steps).toHaveLength(1);
      expect(ex.steps[0].id).toBe(ex.id);
    }
  });

  it("numbers multi-step examples 1..n with matching sub-ids", () => {
    const multi = content.examples.filter((e) => e.multiStep);
    expect(multi.length).toBeGreaterThan(0);
    for (const ex of multi) {
      ex.steps.forEach((s, i) => {
        expect(s.index).toBe(i + 1);
        expect(s.total).toBe(ex.steps.length);
        expect(s.id).toBe(`${ex.id}.${i + 1}`);
        expect(s.exampleId).toBe(ex.id);
      });
    }
  });

  it("never yields an example with zero steps or an empty response", () => {
    for (const ex of content.examples) {
      expect(ex.steps.length).toBeGreaterThan(0);
      for (const s of ex.steps) {
        expect(s.prompt.trim()).not.toBe("");
        expect(s.response.trim()).not.toBe("");
      }
    }
  });

  it("keeps chapters with no authored examples, rather than dropping them", () => {
    // Both books have chapters authored ahead of their content; a listing must
    // still be able to show them.
    const chapters = content.books.flatMap((b) => b.sections.flatMap((s) => s.chapters));
    expect(chapters.filter((c) => c.examples.length === 0).length).toBeGreaterThan(0);
  });

  it("tags every example with its book, chapter and language", () => {
    for (const ex of content.examples) {
      expect(ex.bookId).toBeTruthy();
      expect(ex.chapterNumber).toBeGreaterThan(0);
      expect(["python", "java"]).toContain(ex.language);
    }
  });

  it("copies exercise dependencies onto every normalized step", () => {
    const pygameIds = ["py-9-01", "py-9-02", "py-9-03", "py-10-01", "py-10-02", "py-10-03"];
    const pygame: Dependency[] = [
      { kind: "python-package", package: "pygame-ce", module: "pygame" },
      { kind: "python-package", package: "Pillow", module: "PIL" },
    ];
    const mavenIds = [
      // Book order: the traffic light class (java-6-16, no printed prompt) comes before its bad tests.
      ...["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "16", "11", "12", "13", "14", "15"].map((n) => `java-6-${n}`),
      // The chapter 7 library project (book order: Book, java-7-13, comes after java-7-02).
      ...["01", "02", "13", "03", "04", "05", "07", "08", "10", "11"].map((n) => `java-7-${n}`),
      // The chapter 8 playlist and chapter 9 farmers' market projects (their prompts ask for a Maven subfolder).
      ...["01", "02", "03", "04", "06", "08", "10", "11", "12"].map((n) => `java-8-${n}`),
      ...["01", "02", "03", "04", "06", "07", "10", "09"].map((n) => `java-9-${n}`),
      "java-11-01",
      "java-11-02",
      "java-12-01",
      "java-12-02",
      "java-12-03",
      "java-12-04",
      "java-12-05",
      "java-12-06",
    ];
    const maven: Dependency[] = [{ kind: "system-command", package: "Maven", command: "mvn" }];

    for (const [ids, expected] of [[pygameIds, pygame], [mavenIds, maven]] as const) {
      for (const id of ids) {
        const example = content.examples.find((candidate) => candidate.id === id);
        expect(example?.dependencies).toEqual(expected);
        expect(example?.steps.every((step) => JSON.stringify(step.dependencies) === JSON.stringify(expected))).toBe(true);
      }
    }
    expect(content.examples.filter((example) => example.dependencies).map((example) => example.id))
      .toEqual([...mavenIds, ...pygameIds]);
  });

  it("marks the app classes the book prints after a domain class as printed scaffold files", () => {
    // One prompt, two printed listings: the response is the domain class and the
    // app class lives in the scaffold. IDE surfaces show printed files to the reader.
    const printed = content.steps.flatMap((step) =>
      (step.scaffold?.files ?? []).filter((file) => file.printed).map((file) => `${step.id}:${file.path}`));
    expect(printed).toEqual([
      "java-8-13:EmergencyRoomApp.java",
      "java-9-05:WeatherApp.java",
      "java-9-08:SportsTeamStatsApp.java",
    ]);
    for (const step of content.steps) {
      for (const file of step.scaffold?.files ?? []) {
        if (file.printed) {
          expect(typeof file.content).toBe("string");
          expect(step.execution.entrypoint).toBe(file.path);
        }
      }
    }
  });
});

describe("explanation wording in the real books", () => {
  const text = (id: string) =>
    content.steps.find((step) => step.id === id)!.explanation!.lines.map((line) => line.text).join(" ");

  it("treats single-quoted f-string keys as a style choice on Python 3.12+ (book run 7, py 5.6)", () => {
    for (const id of ["py-5-05", "py-5-10", "py-5-11"]) {
      expect(text(id), id).not.toMatch(/have to use single quotes|are needed so they do not clash/);
      expect(text(id), id).toContain("before Python 3.12");
    }
    expect(text("py-5-05")).not.toContain("something you can loop over");
  });

  it("keys the reduce start value to reduce and the muffin maths to the muffins line (book run 7, py 5.7)", () => {
    const lines = content.steps.find((step) => step.id === "py-5-06")!.explanation!.lines;
    expect(lines.find((line) => line.code.startsWith("total_eggs = reduce("))!.text).toContain("is where the count starts");
    expect(lines.find((line) => line.code === "muffins = total_eggs * 6")!.text).toContain("Each egg makes 6 muffins");
  });

  it("says py-7-14's printed test file is a fragment, as py-7-11 does (book run 7, py 7.2)", () => {
    expect(text("py-7-14")).not.toContain("tests run when you execute this file directly");
    expect(text("py-7-14")).toContain("fragment rather than a program you can run");
  });

  it("calls the person typing input the user (book run 7, py 2.3)", () => {
    expect(text("py-2-10")).toContain("If the user types");
  });
});

describe("strict mode", () => {
  const bookWithNoId: RawBook = {
    title: "T",
    tag: "py",
    language: "python",
    sections: [
      {
        title: "S",
        chapters: [
          { title: "Chapter 1: C", examples: [{ id: "", title: "no id", prompt: "p", response: "r" }] },
        ],
      },
    ],
  };

  it("rejects an example with no id", () => {
    expect(() => loadFromRaw([{ filename: "ai-first-python-programming.json", book: bookWithNoId }])).toThrow(
      /has no id/,
    );
  });

  it("skips it when lenient", () => {
    const c = loadFromRaw([{ filename: "ai-first-python-programming.json", book: bookWithNoId }], {
      strict: false,
    });
    expect(c.examples).toHaveLength(0);
  });

  it("rejects a book that declares no language and whose filename reveals none", () => {
    const undeclared = { ...bookWithNoId, language: undefined } as unknown as RawBook;
    expect(() => loadFromRaw([{ filename: "mystery.json", book: undeclared }])).toThrow(/language/);
  });
});

describe("replay verification (book run 7, java R.4)", () => {
  const schema = JSON.parse(readFileSync(join(import.meta.dir, "..", "schema", "content.schema.json"), "utf8"));
  const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
  const bookWith = (verification: unknown): RawBook => ({
    title: "T",
    tag: "java",
    language: "java",
    sections: [
      {
        title: "S",
        chapters: [
          {
            title: "Chapter 1: C",
            examples: [
              {
                id: "java-1-01",
                title: "t",
                prompt: "p",
                response: "r",
                replay: {
                  operations: [{ type: "write", path: "A.java", content: "class A {}" }],
                  ...(verification === undefined ? {} : { verification }),
                },
              },
            ],
          },
        ],
      },
    ],
  }) as RawBook;

  it("is optional, and carries through the loader when present", () => {
    expect(validate(bookWith(undefined))).toBe(true);
    const verification = { commands: [["mvn", "-q", "clean", "test"]] };
    expect(validate(bookWith(verification))).toBe(true);
    const loaded = loadFromRaw([{ filename: "ai-first-java-programming.json", book: bookWith(verification) }]);
    expect(loaded.steps[0].replay?.verification).toEqual(verification);
  });

  it("rejects empty or malformed command lists", () => {
    for (const bad of [{}, { commands: [] }, { commands: [[]] }, { commands: [[""]] }, { commands: [["mvn"]], extra: 1 }])
      expect(validate(bookWith(bad)), JSON.stringify(bad)).toBe(false);
  });

  it("is given to the Java steps whose self-contained path otherwise ran no tests", () => {
    const withVerification = content.steps.filter((step) => step.replay?.verification).map((step) => step.id);
    expect(withVerification).toEqual(["java-12-03", "java-12-04", "java-12-06"]);
  });
});
