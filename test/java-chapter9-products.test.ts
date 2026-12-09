import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { loadFromDirectory } from "../src/loader";

const content = loadFromDirectory(join(import.meta.dir, "..", "books"), { includeUnpublished: true });
const RUNS_ON_BOOK_PRODUCTS = ["java-9-04", "java-9-06", "java-9-09", "java-9-10"];

function scaffoldFile(id: string, path: string): string | undefined {
  const step = content.steps.find((candidate) => candidate.id === id);
  return step?.scaffold?.files.find((file) => file.path === path)?.content;
}

describe("Java chapter 9 farmers' market product list", () => {
  test("every trimmed listing runs on one identical copy of the book's products", () => {
    const copies = RUNS_ON_BOOK_PRODUCTS.map((id) => scaffoldFile(id, "src/main/java/MarketData.java"));
    for (const [index, copy] of copies.entries())
      expect(copy, `${RUNS_ON_BOOK_PRODUCTS[index]} ships MarketData.java`).toBeString();
    expect(new Set(copies).size).toBe(1);
  });

  test("the copy holds exactly the eleven products Code Block 9-9 adds", () => {
    const listing = content.steps.find((step) => step.id === "java-9-03")!.response.split("\n");
    const bookProducts = listing.filter((line) => line.trim().startsWith("products.add("));
    expect(bookProducts).toHaveLength(11);
    const copy = scaffoldFile("java-9-04", "src/main/java/MarketData.java")!.split("\n");
    expect(copy.filter((line) => line.trim().startsWith("products.add("))).toEqual(bookProducts);
  });

  test("each of those exercises runs the runner, not a stand-in", () => {
    for (const id of RUNS_ON_BOOK_PRODUCTS) {
      const step = content.steps.find((candidate) => candidate.id === id)!;
      expect(step.execution.commands?.at(-1), id).toEqual(["java", "-cp", "target/classes", "FarmersMarketBookRun"]);
      expect(step.scaffold?.files.map((file) => file.path).sort(), id).toEqual([
        "pom.xml",
        "src/main/java/FarmersMarketBookRun.java",
        "src/main/java/MarketData.java",
        "src/main/java/MarketProduct.java",
      ]);
    }
  });
});
