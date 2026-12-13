import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { loadFromDirectory } from "../src/loader";
import { failedOnlyAssertions } from "../scripts/lib/verify";

const content = loadFromDirectory(join(import.meta.dir, "..", "books"));
const chapter = content.books
  .find((book) => book.tag === "java")!
  .sections.flatMap((section) => section.chapters)
  .find((candidate) => candidate.number === 6)!;

describe("AI First Java Chapter 6 Maven progression", () => {
  test("starts with the first authored class and contains no setup-only exercise", () => {
    expect(content.examples.some((example) => example.id === "java-6-00")).toBe(false);
    expect(chapter.examples.slice(0, 3).map((example) => example.id)).toEqual([
      "java-6-01",
      "java-6-02",
      "java-6-03",
    ]);
    expect(chapter.examples[0]?.steps[0]?.scaffold?.files.find((file) => file.path === "pom.xml")?.content)
      .toContain("junit-jupiter");
    const pom = chapter.examples[0]?.steps[0]?.scaffold?.files.find((file) => file.path === "pom.xml")?.content;
    expect(pom).toContain("<maven.compiler.source>17</maven.compiler.source>");
    expect(pom).toContain("<maven.compiler.target>17</maven.compiler.target>");
  });

  test("uses one Maven workspace with outcome-specific verification", () => {
    for (const example of chapter.examples) {
      const scaffold = example.steps[0]?.scaffold;
      expect(scaffold?.projectRoot, example.id).toBe("chapter-6-testing");
      expect(example.steps[0]?.execution.commands?.[0]?.[0], example.id).toBe("mvn");
      expect(example.steps[0]?.execution.mode, example.id).toBeDefined();
      expect(example.dependencies).toEqual([
        { kind: "system-command", package: "Maven", command: "mvn" },
      ]);
    }
  });

  test("compiles class-only prompts and uses the real pom for Mockito", () => {
    const thermostat = content.steps.find((step) => step.id === "java-6-01")!;
    expect(thermostat.execution.mode).toBe("compile");
    expect(thermostat.execution.commands).toEqual([["mvn", "-q", "-DskipTests", "compile"]]);
    expect(thermostat.execution.launch).toBeUndefined();
    expect(thermostat.explanation?.summary).toContain("rather than an application");

    const mockito = content.steps.find((step) => step.id === "java-6-14")!;
    const pom = mockito.scaffold?.files.find((file) => file.path === "pom.xml");
    expect(pom?.content).toContain("mockito-core");
    expect(mockito.scaffold?.files.some((file) => file.path.includes("MockitoDependencyNote"))).toBe(false);
  });

  test("builds one cumulative project in book order", () => {
    // The reader keeps every earlier file; a step may only clean what the book
    // has made obsolete by then, never earlier work it still builds on.
    const written = new Set<string>();
    for (const example of chapter.examples) {
      const step = example.steps[0]!;
      const scaffold = step.scaffold!;
      for (const clean of scaffold.clean ?? []) {
        if (clean.endsWith("ThermostatDemo.java")) continue; // shipped by earlier content versions
        expect(written.has(clean), `${example.id} cleans ${clean}`).toBe(true);
        written.delete(clean);
      }
      written.add(scaffold.responsePath!);
      for (const file of scaffold.files) written.add(file.path);
      expect([...written].some((path) => path.endsWith("ThermostatDemo.java")), example.id).toBe(false);
    }
    // CB 6-6 changes the constructor, so CB 6-2's app is obsolete until CB 6-23.
    expect(content.steps.find((step) => step.id === "java-6-05")!.scaffold?.clean).toContain(
      "src/main/java/ThermostatApp.java",
    );
  });

  test("runs the sensor tests to show the book's four failures", () => {
    const sensor = content.steps.find((step) => step.id === "java-6-13")!;
    expect(sensor.execution.mode).toBe("test");
    expect(sensor.execution.commands).toEqual([["mvn", "-q", "test", "-Dtest=ThermostatTest"]]);
    expect(sensor.expectsException).toBe(true);
    const files = sensor.scaffold!.files.map((file) => file.path);
    expect(files).toEqual(expect.arrayContaining([
      "src/main/java/Thermostat.java",
      "src/main/java/ThermostatApp.java",
      "src/test/java/ThermostatTest.java",
    ]));
  });

  test("an expected test failure never excuses a compile error", () => {
    expect(failedOnlyAssertions("[ERROR] Tests run: 7, Failures: 4, Errors: 0, Skipped: 0")).toBe(true);
    expect(failedOnlyAssertions("[ERROR] COMPILATION ERROR :\n[ERROR] /x/ThermostatApp.java:[3,33] constructor")).toBe(false);
    expect(failedOnlyAssertions("[ERROR] Tests run: 7, Failures: 0, Errors: 0, Skipped: 0")).toBe(false);
  });

  test("java-6-11's explanation uses the book's American spelling (book run 7, java 6.3)", () => {
    const explanation = JSON.stringify(content.steps.find((step) => step.id === "java-6-11")!.explanation);
    expect(explanation).not.toMatch(/colour|behaviour/i);
  });
});
