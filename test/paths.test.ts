import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import { exercisePath, suggestFilename } from "../src/filenames";
import { loadFromDirectory } from "../src/loader";

/**
 * Independent exercises must never want the same file. An explicitly shared
 * project is the exception: its checkpoints intentionally evolve the same path.
 *
 * Whole chapters evolve one file — Python 7 builds a single test file across five
 * exercises, and java-6-01/05/07/09 all declare `public class Thermostat`. Writing
 * them all to one name means each exercise destroys the last, which is a poor
 * experience however carefully the tool handles it.
 *
 * Numbering the filename is not available in Java: javac requires the public class
 * and the file to share a name, and renaming the class would break the promise that
 * the code matches the printed page. A clashing exercise gets its own directory.
 */

const content = loadFromDirectory(join(import.meta.dir, "..", "books"));

describe("where an exercise is written", () => {
  it("gives no two exercises the same path", () => {
    const seen = new Map<string, string>();
    for (const e of content.examples) {
      if (e.scaffold?.projectRoot) continue;
      const key = `${e.bookTag}/${exercisePath(e)}`;
      // A declared rewrite changes the earlier exercise's file in place.
      if (e.rewrites && seen.get(key) === e.rewrites) continue;
      expect(seen.has(key), `${e.id} and ${seen.get(key)} both want ${key}`).toBe(false);
      seen.set(key, e.id);
    }
  });

  it("rewrites an earlier exercise's file in place when the book says so", () => {
    // CB 2-17 asks the reader to rewrite CB 2-16, so both are one root file.
    const input = content.examples.find((e) => e.id === "java-2-10")!;
    const rewrite = content.examples.find((e) => e.id === "java-2-12")!;
    expect(rewrite.rewrites).toBe("java-2-10");
    expect(exercisePath(input)).toBe("WelcomeNameInput.java");
    expect(exercisePath(rewrite)).toBe("WelcomeNameInput.java");
  });

  it("leaves an unshared name at the top of the folder", () => {
    const hello = content.examples.find((e) => e.id === "py-1-01")!;
    expect(exercisePath(hello)).toBe("HelloWorld.py");
    expect(hello.dir).toBeUndefined();
  });

  it("gives a shared name its own directory, named for the exercise", () => {
    const first = content.examples.find((e) => e.id === "py-7-01")!;
    const second = content.examples.find((e) => e.id === "py-7-02")!;
    expect(exercisePath(first)).toBe("py-7-01/assert.py");
    expect(exercisePath(second)).toBe("py-7-02/assert.py");
  });

  it("keeps the filename javac demands, even when relocated", () => {
    // The class name is not ours to change; only the directory is.
    for (const id of ["java-6-01", "java-6-05"]) {
      const e = content.examples.find((x) => x.id === id)!;
      expect(exercisePath(e).endsWith("/Thermostat.java")).toBe(true);
      expect(suggestFilename(e)).toBe("Thermostat.java");
    }
  });

  it("keeps Chapter 6 checkpoints in one Maven project", () => {
    for (const id of ["java-6-01", "java-6-05", "java-6-07"]) {
      const e = content.examples.find((candidate) => candidate.id === id)!;
      expect(exercisePath(e)).toBe("chapter-6-testing/src/main/java/Thermostat.java");
    }
  });

  it("never escapes the learner's folder", () => {
    for (const e of content.examples) {
      const p = exercisePath(e);
      expect(p.startsWith("/")).toBe(false);
      expect(p.includes("..")).toBe(false);
    }
  });
});
