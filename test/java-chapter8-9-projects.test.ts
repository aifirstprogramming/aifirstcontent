import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { loadFromDirectory } from "../src/loader";

const content = loadFromDirectory(join(import.meta.dir, "..", "books"));
const chapter = (number: number) =>
  content.books
    .find((book) => book.tag === "java")!
    .sections.flatMap((section) => section.chapters)
    .find((candidate) => candidate.number === number)!;

// java-8-01 and java-9-01 ask for "a subfolder with a small Maven Java app", so the
// exercises that build on that app write into it, as Chapter 7's library does.
// The book's separate programs (book list, print queue, browser history, emergency
// room; weather, sports team) stay standalone files.
const PROJECTS: { chapter: number; root: string; ids: string[]; shared: Record<string, string> }[] = [
  {
    chapter: 8,
    root: "java-8",
    ids: ["java-8-01", "java-8-02", "java-8-03", "java-8-04", "java-8-06", "java-8-08", "java-8-10", "java-8-11", "java-8-12"],
    shared: { "src/main/java/Song.java": "java-8-01" },
  },
  {
    chapter: 9,
    root: "java-9",
    ids: ["java-9-01", "java-9-02", "java-9-03", "java-9-04", "java-9-06", "java-9-07", "java-9-10", "java-9-09"],
    shared: { "src/main/java/MarketProduct.java": "java-9-01" },
  },
];

describe("AI First Java Chapter 8 and 9 Maven projects", () => {
  for (const project of PROJECTS) {
    test(`chapter ${project.chapter}: the app's exercises build one Maven project in ${project.root}/`, () => {
      for (const id of project.ids) {
        const step = content.steps.find((candidate) => candidate.id === id)!;
        const example = content.examples.find((candidate) => candidate.id === id)!;
        expect(step.scaffold?.projectRoot, id).toBe(project.root);
        expect(step.scaffold?.responsePath, id).toStartWith("src/main/java/");
        expect(step.scaffold?.files.find((file) => file.path === "pom.xml")?.content, id).toContain("junit-jupiter");
        for (const file of step.scaffold?.files ?? []) {
          if (file.path !== "pom.xml") expect(file.path, id).toStartWith("src/main/java/");
          const owner = project.shared[file.path];
          if (owner) expect(file.fromExercise, id).toBe(owner);
        }
        const commands = step.execution.commands!;
        expect(commands.at(-1)?.slice(0, 3), id).toEqual(["java", "-cp", "target/classes"]);
        // A printed fragment cannot build the whole project, so a snippet compiles
        // only its runner; every complete listing builds with Maven.
        expect(commands[0]?.[0], id).toBe(example.kind === "snippet" ? "javac" : "mvn");
      }
      expect(
        chapter(project.chapter)
          .examples.filter((example) => example.steps[0]?.scaffold?.projectRoot === project.root)
          .map((example) => example.id),
      ).toEqual(project.ids);
    });
  }
});
