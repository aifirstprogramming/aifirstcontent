import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { loadFromDirectory } from "../src/loader";

const content = loadFromDirectory(join(import.meta.dir, "..", "books"));
const chapter = content.books
  .find((book) => book.tag === "java")!
  .sections.flatMap((section) => section.chapters)
  .find((candidate) => candidate.number === 7)!;

// The library exercises; PackingList, RSVP and Glossary are separate programs.
const LIBRARY = [
  "java-7-01",
  "java-7-02",
  "java-7-13",
  "java-7-03",
  "java-7-04",
  "java-7-05",
  "java-7-07",
  "java-7-08",
  "java-7-10",
  "java-7-11",
];

describe("AI First Java Chapter 7 library project", () => {
  test("the library exercises build one Maven project, as CB 7-4's prompt asks", () => {
    for (const id of LIBRARY) {
      const step = content.steps.find((candidate) => candidate.id === id)!;
      expect(step.scaffold?.projectRoot, id).toBe("java-7");
      expect(step.scaffold?.files.find((file) => file.path === "pom.xml")?.content, id).toContain("junit-jupiter");
      expect(step.execution.commands?.[0], id).toEqual(["mvn", "-q", "-DskipTests", "compile"]);
    }
    expect(chapter.examples.filter((example) => example.steps[0]?.scaffold?.projectRoot === "java-7").map((e) => e.id))
      .toEqual(LIBRARY);
  });

  test("Library.java and Book.java each have one home that later exercises reuse", () => {
    for (const id of LIBRARY) {
      const step = content.steps.find((candidate) => candidate.id === id)!;
      const expected = id === "java-7-13" ? "src/main/java/Book.java" : "src/main/java/Library.java";
      expect(step.scaffold?.responsePath, id).toBe(expected);
      const book = step.scaffold?.files.find((file) => file.path.endsWith("Book.java"));
      if (book) {
        expect(book.path, id).toBe("src/main/java/Book.java");
        // A reference, not a copy, so the reader's Book.java is the one every exercise uses.
        expect(book.fromExercise, id).toBe("java-7-13");
        expect(book.content, id).toBeUndefined();
      }
    }
  });

  test("explanations of collapsed listings say the earlier code is in comments (book run 7, java 7.1)", () => {
    // CB 7-16/7-19/7-21 show output from the full program; the reader runs the
    // collapsed listing, so the explanation has to say why less is printed.
    for (const id of ["java-7-05", "java-7-07", "java-7-08"]) {
      const text = content.steps.find((step) => step.id === id)!.explanation!.lines.map((line) => line.text).join(" ");
      expect(text, id).toContain("collapsed into comments");
      expect(text, id).toContain("prints only");
    }
  });
});
