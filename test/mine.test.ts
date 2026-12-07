/**
 * The manuscript miner, on small synthetic paragraph lists.
 *
 * The books are not open source, so none of this text comes from them: each
 * fixture is invented to reproduce one shape the real manuscripts have, named after
 * the listing that exposed it.
 */
import { describe, expect, it } from "bun:test";
import type { Paragraph } from "../scripts/lib/docx";
import {
  hasCodeMarkers,
  isBodyPrompt,
  isOutputListing,
  looksLikeOutput,
  mineJava,
  minePython,
  type BookConfig,
} from "../scripts/lib/mine";

const PY: BookConfig = { tag: "py", language: "python", root: "/unused", includeAppendix: false };
const JAVA: BookConfig = { tag: "java", language: "java", root: "/unused", includeAppendix: false };

const p = (style: string, text: string): Paragraph => ({ style, text });
const code = (...lines: string[]) => lines.map((l) => p("Code", l));
const py = (paras: Paragraph[]) => minePython(paras, PY, 1, "test.docx");
const java = (paras: Paragraph[]) => mineJava(paras, JAVA, 1, "test.docx");

describe("minePython: what must keep working", () => {
  it("pairs a Code-styled prompt with the captioned listing after it", () => {
    const found = py([
      p("Heading2", "Counting Apples"),
      p("Code", "Write a program that counts the apples in a basket."),
      p("BodyTextFirst", "This prompt generates the program in Listing 1-1."),
      p("CodeCaption", "Listing 1-1. A program that counts apples."),
      ...code("apples = 3", "print(apples)"),
      p("BodyTextFirst", "The program stores the count in a variable."),
    ]);
    expect(found).toHaveLength(1);
    expect(found[0].prompt).toBe("Write a program that counts the apples in a basket.");
    expect(found[0].response).toBe("apples = 3\nprint(apples)");
    expect(found[0].chapter).toBe(1);
    expect(found[0].heading).toBe("Counting Apples");
  });

  it("skips a listing whose caption says it is output, even when it looks like code", () => {
    // The shape of an exercise whose code is a screenshot: only the output is text.
    const found = py([
      p("Code", "Write a program that counts the apples in a basket."),
      p("BodyTextFirst", "Running the program gives the result in Listing 1-1."),
      p("CodeCaption", "Listing 1-1. Output of the apple counter."),
      ...code("apples = 3"),
    ]);
    expect(found).toHaveLength(0);
  });

  it("does not take a second listing for a prompt an earlier listing claimed", () => {
    const found = py([
      p("Code", "Write a program that counts the apples in a basket."),
      p("CodeCaption", "Listing 1-1. A program that counts apples."),
      ...code("apples = 3", "print(apples)"),
      p("BodyTextFirst", "Running it shows the count."),
      p("CodeCaption", "Listing 1-2. The apple count."),
      ...code("3"),
    ]);
    expect(found).toHaveLength(1);
  });
});

describe("minePython: output captions (Listings 4-1 and 4-22)", () => {
  it("keeps a code listing whose caption says it prints something", () => {
    const found = py([
      p("Code", "Help Pat make a packing list for a camping trip using a list."),
      p("CodeCaption", "Listing 1-1. Code which creates the packing list and prints it."),
      ...code('items = ["tent", "lamp"]', "for item in items:", "    print(item)"),
    ]);
    expect(found).toHaveLength(1);
    expect(found[0].response).toContain("for item in items:");
  });

  it("still skips a transcript whose caption never mentions output", () => {
    const found = py([
      p("Code", "Write a program that adds up the apples each child picked."),
      p("BodyTextFirst", "Here is what happened when I ran it with 2 and 5."),
      p("CodeCaption", "Listing 1-2. Program that totals the apples with input 2 and 5."),
      ...code("Apples picked by Ann: 2", "Apples picked by Ben: 5", "Total apples: 7"),
    ]);
    expect(found).toHaveLength(0);
  });
});

describe("minePython: prompts left in body text (Listings 3-16, 4-20, 5-1)", () => {
  it("accepts an imperative BodyTextFirst prompt and passes over the narrative after it", () => {
    const found = py([
      p("BodyTextFirst", "Robin wants a scoreboard for the chess club."),
      p("BodyTextFirst", "Create a scoreboard for the chess club with three players using a dictionary."),
      p("BodyTextFirst", "Running this prompt will create a program in Listing 1-3 that stores each score."),
      p("CodeCaption", "Listing 1-3. The chess club scoreboard."),
      ...code('scores = {"Robin": 3, "Sam": 2}', "print(scores)"),
    ]);
    expect(found).toHaveLength(1);
    expect(found[0].prompt).toBe("Create a scoreboard for the chess club with three players using a dictionary.");
  });

  it("accepts an instruction that starts in lower case", () => {
    const found = py([
      p("BodyTextFirst", "write a simple loop program that counts down from 3"),
      p("BodyTextFirst", "This prompt gave the result as follows in Listing 1-4."),
      p("CodeCaption", "Listing 1-4. A countdown loop."),
      ...code("n = 3", "while n > 0:", "    print(n)", "    n -= 1"),
    ]);
    expect(found).toHaveLength(1);
    expect(found[0].prompt).toBe("write a simple loop program that counts down from 3");
  });

  it("accepts a BodyTextCont prompt", () => {
    const found = py([
      p("BodyTextCont", "Modify this program so it also counts the pears in the basket."),
      p("CodeCaption", "Listing 1-5. Apples and pears."),
      ...code("apples = 3", "pears = 2", "print(apples, pears)"),
    ]);
    expect(found).toHaveLength(1);
  });

  it("never takes narrative that only mentions an instruction verb", () => {
    const found = py([
      p("BodyTextFirst", "Running this prompt will create a nested program in Listing 1-6 for the club."),
      p("CodeCaption", "Listing 1-6. The chess club scoreboard."),
      ...code('scores = {"Robin": 3}', "print(scores)"),
    ]);
    expect(found).toHaveLength(0);
  });

  it("does not reach far back through body text for a prompt", () => {
    const found = py([
      p("BodyTextFirst", "Write a story about the chess club and its three best players."),
      p("BodyTextCont", "The club meets every Tuesday in the library."),
      p("BodyTextCont", "Robin has won most of the games this season."),
      p("BodyTextCont", "Sam is catching up quickly after a slow start."),
      p("CodeCaption", "Listing 1-7. The chess club scoreboard."),
      ...code('scores = {"Robin": 3}', "print(scores)"),
    ]);
    expect(found).toHaveLength(0);
  });

  it("still prefers a Code-styled prompt further back over narrative", () => {
    const found = py([
      p("Code", "Write a program that tracks the chess club scores."),
      p("BodyTextFirst", "This will generate a program that tracks scores in Listing 1-8."),
      p("CodeCaption", "Listing 1-8. Chess scores."),
      ...code('scores = {"Robin": 3}', "print(scores)"),
    ]);
    expect(found[0].prompt).toBe("Write a program that tracks the chess club scores.");
  });
});

describe("minePython: layout around a listing (Listing 5-15)", () => {
  it("skips empty paragraphs between the caption and the code", () => {
    const found = py([
      p("Code", "Use a lambda function to sort the goats by age, oldest first"),
      p("CodeCaption", "Listing 1-9. Goats sorted by age."),
      p("BodyTextFirst", ""),
      ...code('goats = [{"name": "Gus", "age": 4}]', 'print(sorted(goats, key=lambda g: g["age"]))'),
    ]);
    expect(found).toHaveLength(1);
    expect(found[0].response).toContain("lambda g");
  });

  it("does not let a data row be mistaken for a prompt", () => {
    const found = py([
      p("Code", "Write a program that lays out the rocks on the map."),
      p("CodeCaption", "Listing 1-10. The rock layout."),
      ...code("ROCKS = [", '    (1, 2, "rock"), (3, 4, "rock"),', '    (5, 6, "rock"), (7, 8, "rock"),', "]"),
      p("BodyTextFirst", "Each tuple is a column, a row and a kind."),
      p("CodeCaption", "Listing 1-11. The tree class."),
      ...code("class Tree:", "    pass"),
    ]);
    expect(found).toHaveLength(1);
    expect(found[0].response).toContain('(5, 6, "rock")');
  });
});

describe("minePython: plans and file trees (Chapters 9 and 10)", () => {
  it("reports the prompt with no code, rather than pairing it with a file tree", () => {
    const found = py([
      p("Code", "Make a game about a lost kitten finding its way home."),
      p("BodyTextFirst", "The agent creates these files."),
      p("CodeCaption", "Listing 1-1. The file structure for kittengame."),
      ...code("kittengame/", "    main.py", "    sprites.py"),
    ]);
    expect(found).toHaveLength(1);
    expect(found[0].prompt).toBe("Make a game about a lost kitten finding its way home.");
    expect(found[0].response).toBeNull();
  });

  it("ignores a design summary and does not take a prompt out of a plan's lines", () => {
    const found = py([
      p("Code", "Add a second level to the kitten game with more obstacles."),
      p("CodeCaption", "Listing 1-2. The design summary section within the agent's plan."),
      p("Code", "Design summary"),
      p("Code", " - Level 1 stays exactly as it is now, with no gameplay change."),
      p("Code", "Algorithm — a new helper module that has no game dependency at all"),
      p("BodyTextFirst", "Accept the plan and the agent builds the level."),
      p("CodeCaption", "Listing 1-3. The second level."),
      ...code("LEVEL_2 = make_level(rocks=12)"),
    ]);
    expect(found).toHaveLength(1);
    expect(found[0].response).toBeNull();
  });
});

describe("mineJava", () => {
  it("pairs a Prompt: label with the Code run after it", () => {
    const found = java([
      p("BodyTextCont", "Prompt: Create a Java program that greets the user by name."),
      p("BodyTextCont", "The generated code is next."),
      ...code("public class Greeter {", "    public static void main(String[] args) {", '        System.out.println("Hi");', "    }", "}"),
      p("CodeCaption", "Code Block 1-1: Greeter"),
    ]);
    expect(found).toHaveLength(1);
    expect(found[0].prompt).toBe("Create a Java program that greets the user by name.");
    expect(found[0].kind).toBe("program");
  });

  it("keeps the bullet lines that continue a prompt (java-8-05)", () => {
    const found = java([
      p("BodyTextCont", "Prompt: Using the shop app, create a new Java file for a basket with the following:"),
      p("BodyTextCont", "- sort by price and by name"),
      p("BodyTextCont", "- compare two baskets for shared items"),
      p("BodyTextCont", "The generated code is shown next."),
      ...code("public class BasketApp {", "}"),
    ]);
    expect(found).toHaveLength(1);
    expect(found[0].prompt).toBe(
      "Using the shop app, create a new Java file for a basket with the following:\n" +
        "- sort by price and by name\n" +
        "- compare two baskets for shared items",
    );
  });

  it("does not take Code-styled dash lines as prompt bullets", () => {
    const found = java([
      p("BodyTextCont", "Prompt: Print the genres of every book in the library."),
      ...code("- Mystery", "- Fantasy"),
      p("CodeCaption", "Code Block 1-2: The output from the library"),
    ]);
    expect(found).toHaveLength(0);
  });

  it("keeps a CSV data listing even though it has no code in it", () => {
    const found = java([
      p("BodyTextCont", "Prompt: Could you create a sample .csv file of purchases for testing?"),
      ...code("date,item,amount", "2026-01-02,bread,3.50", "2026-01-03,milk,1.20"),
      p("CodeCaption", "Code Block 1-3: Sample purchases"),
    ]);
    expect(found).toHaveLength(1);
  });
});

describe("output and prompt heuristics", () => {
  it("tells code from output", () => {
    expect(hasCodeMarkers("total = 1 + 2\nprint(total)")).toBe(true);
    expect(hasCodeMarkers("int x = 5;")).toBe(true);
    expect(hasCodeMarkers("for x in range(3):")).toBe(true);
    expect(looksLikeOutput("Total balls: 13\nThanks for playing")).toBe(true);
    expect(looksLikeOutput("{'Ann': 'B', 'Ben': 'A'}")).toBe(true);
    // A toString() transcript is output too.
    expect(looksLikeOutput("Book{title='Dune', author='Herbert'}")).toBe(true);
  });

  it("treats data and config files as not output", () => {
    expect(looksLikeOutput("<dependency>\n  <artifactId>x</artifactId>\n</dependency>")).toBe(false);
    expect(looksLikeOutput("a,b,c\n1,2,3")).toBe(false);
  });

  it("decides output listings from the caption first, then the body", () => {
    expect(isOutputListing("Listing 1-1. The output of the game.", "x = 1")).toBe(true);
    expect(isOutputListing("Listing 1-1. Code that builds the list and prints it out.", "print(items)")).toBe(false);
    expect(isOutputListing("Listing 1-1. The shopping list, printed.", "cake\nballoons")).toBe(true);
  });

  it("recognises body-text prompts only when they are instructions", () => {
    expect(isBodyPrompt("Create a function to help Bo with two chores: sweeping and dusting.")).toBe(true);
    expect(isBodyPrompt("write a simple while loop program that counts from 1 to 3")).toBe(true);
    expect(isBodyPrompt("This prompt will create a program that greets the user.")).toBe(false);
    expect(isBodyPrompt("Using this prompt adds a new class to the program.")).toBe(false);
    expect(isBodyPrompt("Robin wants to create a scoreboard for the club.")).toBe(false);
  });
});

describe("tracked changes in the manuscript", () => {
  it("reads a paragraph as it is with every change accepted", async () => {
    const { acceptedView } = await import("../scripts/lib/docx");
    const para =
      '<w:pPr><w:pStyle w:val="Code"/><w:pPrChange w:id="1"><w:pPr><w:pStyle w:val="BodyTextCont"/></w:pPr></w:pPrChange></w:pPr>' +
      '<w:del w:id="2" w:author="a"><w:r><w:tab/><w:delText>old</w:delText></w:r></w:del>' +
      '<w:ins w:id="3" w:author="a"><w:r><w:t xml:space="preserve">        new</w:t></w:r></w:ins>';
    const accepted = acceptedView(para);
    expect(accepted).not.toContain("<w:tab/>");
    expect(accepted).not.toContain("BodyTextCont");
    expect(accepted).toContain("        new");
  });
});
