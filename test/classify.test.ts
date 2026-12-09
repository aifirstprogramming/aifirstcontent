/**
 * Scrape classification on synthetic input: what is reported, and what --write
 * would be allowed to apply.
 */
import { describe, expect, it } from "bun:test";
import { bookCodeSha256, classify, excerptOf, type ShippedStep } from "../scripts/lib/classify";
import { promptKey } from "../scripts/lib/docx";
import type { MinedExample } from "../scripts/lib/mine";

const mined = (prompt: string, response: string | null, extra: Partial<MinedExample> = {}): MinedExample => ({
  book: "py",
  chapter: 1,
  prompt,
  response,
  caption: null,
  heading: null,
  suggestedTitle: null,
  kind: "program",
  source: "test.docx",
  prose: "",
  ...extra,
});

const step = (id: string, prompt: string, response: string, status?: string): ShippedStep => ({
  id,
  prompt,
  response,
  chapter: 1,
  exampleId: id,
  title: id,
  ...(status ? { status } : {}),
});

const run = (m: MinedExample[], s: ShippedStep[], text: string[] = []) =>
  classify({ mined: m, shipped: s, fullText: promptKey(text.join("\n")), chaptersInBook: new Set([1]) });

const PROGRAM = [
  "apples = 3",
  "pears = 2",
  "total = apples + pears",
  "print(f'Total fruit: {total}')",
].join("\n");

const BIG = Array.from({ length: 30 }, (_, i) => `value_${i} = compute_something(${i})`).join("\n");

describe("exercises whose prompt the book never prints", () => {
  it("are kept rather than retired as absent", () => {
    const toolPrompt: ShippedStep = { ...step("py-7-14", "Write unit tests for the new speak messages", PROGRAM), bookPrompt: false };
    const r = run([], [toolPrompt], []);
    expect(r.counts.absent).toBe(0);
    expect(r.plan.retire).toEqual([]);
    expect(r.lines.join("\n")).toContain("no-prompt py-7-14");
  });

  it("are still retired when absent without the marker", () => {
    const r = run([], [step("py-7-14", "Write unit tests for the new speak messages", PROGRAM)], []);
    expect(r.plan.retire).toEqual(["py-7-14"]);
  });
});

describe("deliberate differences from the book's code (bookCode)", () => {
  const BOOK = PROGRAM.replace("total = apples + pears", "total = apples + pears    # sum");
  const prompt = "Write a program that adds apples and pears.";

  it("keep ours while the book's listing is the one recorded", () => {
    const kept: ShippedStep = { ...step("py-1-03", prompt, PROGRAM), bookCode: { sha256: bookCodeSha256(BOOK), reason: "comment dropped" } };
    const r = run([mined(prompt, BOOK)], [kept]);
    expect(r.counts.drift).toBe(0);
    expect(r.plan.drift).toEqual([]);
    expect(r.lines.join("\n")).toContain("kept     py-1-03");
  });

  it("report drift again once the book's listing changes", () => {
    const stale: ShippedStep = { ...step("py-1-03", prompt, PROGRAM), bookCode: { sha256: bookCodeSha256(BOOK), reason: "comment dropped" } };
    const r = run([mined(prompt, `${BOOK}\nprint('done')`)], [stale]);
    expect(r.plan.drift.map((d) => d.id)).toEqual(["py-1-03"]);
    expect(r.lines.join("\n")).toContain("changed since bookCode was recorded");
  });
});

describe("retired steps still in the book", () => {
  it("are reported as retired-in-book and never planned", () => {
    const r = run([], [step("py-1-02", "Write a program that counts pears.", "Pears: 2", "retired")], [
      "Write a program that counts pears.",
    ]);
    expect(r.counts.retiredInBook).toBe(1);
    expect(r.lines.join("\n")).toContain("retired-in-book py-1-02");
    expect(r.lines.join("\n")).toContain("reads like program output");
    expect(r.plan).toEqual({ drift: [], reworded: [], retire: [], add: [] });
  });

  it("are not reported once the prompt has left the book", () => {
    const r = run([], [step("py-1-02", "Write a program that counts pears.", PROGRAM, "retired")], []);
    expect(r.counts.retiredInBook).toBe(0);
  });

  it("are not reported when an active step carries the same prompt", () => {
    const prompt = "Write a program that counts pears.";
    const r = run([mined(prompt, PROGRAM)], [step("py-1-02", prompt, "x = 1", "retired"), step("py-1-03", prompt, PROGRAM)], [prompt]);
    expect(r.counts.retiredInBook).toBe(0);
  });
});

describe("output stored as code", () => {
  it("flags a shipped response that reads like program output, without planning anything", () => {
    const prompt = "Write a program that totals the fruit.";
    const r = run([mined(prompt, "Total fruit: 5\nDone")], [step("py-1-01", prompt, "Total fruit: 5\nDone")], [prompt]);
    expect(r.counts.outputLike).toBe(1);
    expect(r.plan.drift).toHaveLength(0);
  });

  it("lists a new example whose code reads like output as a suspect", () => {
    const r = run([mined("Write a program that totals the fruit.", "Total fruit: 5\nDone")], []);
    expect(r.lines.join("\n")).toContain("suspect");
  });
});

describe("drift", () => {
  it("plans drift when both sides are substantial and the code changed", () => {
    const prompt = "Write a program that totals the fruit.";
    const changed = PROGRAM.replace("pears = 2", "pears = 4");
    const r = run([mined(prompt, changed)], [step("py-1-01", prompt, PROGRAM)], [prompt]);
    expect(r.counts.drift).toBe(1);
    expect(r.plan.drift).toEqual([{ id: "py-1-01", response: changed }]);
  });

  it("still plans drift between two small programs", () => {
    const prompt = "Write a Hello World app";
    const r = run([mined(prompt, 'print("Hello, World")')], [step("py-1-01", prompt, 'print("Hello World")')], [prompt]);
    expect(r.counts.drift).toBe(1);
  });

  it("reports, but does not plan, a book listing too small to compare with ours", () => {
    const prompt = "Make a game about a kitten.";
    const r = run([mined(prompt, "kitten/")], [step("py-9-01", prompt, BIG)], [prompt]);
    expect(r.counts.drift).toBe(0);
    expect(r.counts.excerpt).toBe(1);
    expect(r.plan.drift).toHaveLength(0);
  });

  it("reports, but does not plan, a book listing that is an excerpt of ours", () => {
    const prompt = "Add undo to the editor.";
    const excerpt = BIG.split("\n").slice(3, 9).join("\n");
    const r = run([mined(prompt, excerpt)], [step("py-10-02", prompt, BIG)], [prompt]);
    expect(r.counts.excerpt).toBe(1);
    expect(r.plan.drift).toHaveLength(0);
  });

  it("names the plan-or-tree case when a prompt was found with no code", () => {
    const prompt = "Make a game about a kitten.";
    const r = run([mined(prompt, null, { caption: "Listing 9-1. The file structure for kittengame." })], [step("py-9-01", prompt, BIG)], [prompt]);
    expect(r.lines.join("\n")).toContain("plan or file tree");
    expect(r.counts.drift).toBe(0);
  });

  it("excerptOf leaves like-sized listings to ordinary drift", () => {
    expect(excerptOf(PROGRAM, PROGRAM.replace("3", "4"))).toBeNull();
  });
});

describe("unmined steps", () => {
  it("hint when the shipped prompt is itself a line of output", () => {
    const r = run([], [step("py-3-12", "Parrot needs 10 seeds.", PROGRAM)], ["Parrot needs 10 seeds."]);
    expect(r.counts.unmined).toBe(1);
    expect(r.lines.join("\n")).toContain("does not read like an instruction");
  });
});
