import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import type { RawBook, RawExample, RawResponse, ReplayOperation, ReplayVerification } from "../src/types";
import {
  deriveReplay,
  responseExcerptMatches,
  responseExcerptWithElisionsMatches,
  type ResponseMatch,
} from "../scripts/lib/import-showtail";
import { canonicalTreeSha256, sha256 } from "../scripts/lib/retrofit-showtail";
import {
  applyReplayPresentation,
  applyReplayVerification,
  type ReplayPresentation,
} from "../scripts/lib/replay-presentation";
import { parseShowtailReport } from "../scripts/lib/showtail";

const root = join(import.meta.dir, "..");
const manifestPath = join(root, "replays", "java", "pocketcfo", "retrofit-manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
  bookFile: string;
  chapters: Array<{
    number: number;
    title: string;
    exercises: Array<{
      id: string;
      title: string;
      promptSha256: string;
      responseSha256: string;
      responsePath: string;
      responseMatch: ResponseMatch;
      responseElisions?: string[];
      bundle: string;
      segments: Array<{ turn: number; mode: string }>;
      presentation?: ReplayPresentation;
      verification?: ReplayVerification;
    }>;
  }>;
};
const exercises = manifest.chapters.flatMap((chapter) => chapter.exercises);
const book = JSON.parse(readFileSync(join(root, manifest.bookFile), "utf8")) as RawBook;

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

function scaffoldFiles(example: RawExample): Map<string, string> {
  return new Map(
    (example.scaffold?.files ?? []).flatMap((file) =>
      file.content === undefined ? [] : [[file.path, file.content] as const],
    ),
  );
}

describe("PocketCFO Java chapter retrofit", () => {
  test("publishes the eight manuscript exercises in chapter order", () => {
    expect(exercises.map((exercise) => exercise.id)).toEqual([
      "java-11-01",
      "java-11-02",
      "java-12-01",
      "java-12-02",
      "java-12-03",
      "java-12-04",
      "java-12-05",
      "java-12-06",
    ]);
    for (const chapterInput of manifest.chapters) {
      const chapter = book.sections
        .flatMap((section) => section.chapters)
        .find((candidate) => candidate.title === chapterInput.title)!;
      expect(chapter.examples.map((example) => example.id)).toEqual(
        chapterInput.exercises.map((exercise) => exercise.id),
      );
      expect(chapter.examples.every((example) => example.kind === "project")).toBe(true);
      expect(chapter.examples.every((example) => example.status === undefined)).toBe(true);
    }
  });

  test("keeps manuscript prompts and printed excerpts immutable", () => {
    for (const exercise of exercises) {
      const example = target(exercise.id);
      const source = scaffoldFiles(example).get(exercise.responsePath);
      expect(sha256(example.prompt ?? ""), exercise.id).toBe(exercise.promptSha256);
      expect(sha256(response(example.response)), exercise.id).toBe(exercise.responseSha256);
      expect(source, `${exercise.id} response source`).toBeDefined();
      const matches = exercise.responseMatch === "excerpt-with-elisions"
        ? responseExcerptWithElisionsMatches(
            response(example.response),
            source!,
            exercise.responseElisions ?? [],
          )
        : responseExcerptMatches(response(example.response), source!);
      expect(matches, exercise.id).toBe(true);
    }
  });

  test("preserves Claude's source options and stores the book's Other responses separately", () => {
    const exercise = exercises.find((candidate) => candidate.id === "java-11-01")!;
    const example = target(exercise.id);
    const workflow = example.replay!.workflow!;
    const report = JSON.parse(readFileSync(
      join(dirname(manifestPath), exercise.bundle, "bundle", "report.json"),
      "utf8",
    ));
    const events = report.turns[0].events as Array<Record<string, any>>;
    const asks = events.filter((event) => event.type === "tool_use" && event.toolName === "AskUserQuestion");
    const results = new Map(events.filter((event) => event.type === "tool_result").map((event) => [event.toolUseId, event]));
    const sourceQuestions = asks.flatMap((ask) =>
      ask.input.questions.map((question: Record<string, unknown>) => ({ ask, question })));

    for (const question of workflow.questions) {
      const source = sourceQuestions.find((candidate) => candidate.question.question === question.question)!;
      const sourceQuestion = source.question;
      expect(question.options.map(({ id: _id, ...option }) => option), question.id).toEqual(sourceQuestion.options);
      const answer = results.get(source.ask.toolUseId)?.content.answers[sourceQuestion.question];
      if (question.bookDefault) {
        expect(question.bookDefault.text, question.id).toBe(answer);
        expect(question.options.some((option) => option.label === answer), question.id).toBe(false);
      }
    }
    expect(workflow.questions[0].bookDefault!.text.length).toBeGreaterThan(64);
  });

  test("regenerates every replay and scaffold from the sanitized bundles", () => {
    let initialFiles: Map<string, string> | undefined;
    let initialExerciseId: string | undefined;
    for (const exercise of exercises) {
      const example = target(exercise.id);
      const exerciseRoot = join(dirname(manifestPath), exercise.bundle);
      const reportText = readFileSync(join(exerciseRoot, "bundle", "report.json"), "utf8");
      const report = parseShowtailReport(JSON.parse(reportText));
      const files = sourceFiles(join(exerciseRoot, "bundle", "source"));
      const derived = deriveReplay({
        report,
        reportText,
        turnIndex: 0,
        sourceFiles: files,
        response: response(example.response),
        responsePath: exercise.responsePath,
        responseFile: basename(exercise.responsePath),
        responseMatch: exercise.responseMatch,
        responseElisions: exercise.responseElisions,
        initialFiles,
        initialExerciseId,
      });
      expect(
        derived.diagnostics.filter((diagnostic) => diagnostic.severity === "error"),
        exercise.id,
      ).toEqual([]);
      expect(
        applyReplayVerification(applyReplayPresentation(derived.replay!, exercise.presentation), exercise.verification),
        exercise.id,
      ).toEqual(example.replay!);
      expect(derived.scaffold, exercise.id).toEqual(example.scaffold);
      initialFiles = files;
      initialExerciseId = exercise.id;
    }
  });

  test("links every progressive project to the preceding checkpoint", () => {
    expect(exercises.map((exercise) => [
      exercise.id,
      target(exercise.id).replay?.initialState?.fromExercise ?? null,
    ])).toEqual([
      ["java-11-01", null],
      ["java-11-02", "java-11-01"],
      ["java-12-01", "java-11-02"],
      ["java-12-02", "java-12-01"],
      ["java-12-03", "java-12-02"],
      ["java-12-04", "java-12-03"],
      ["java-12-05", "java-12-04"],
      ["java-12-06", "java-12-05"],
    ]);
  });

  test("records deterministic derivative evidence without private source artifacts", () => {
    const forbidden = /\/Users\/|[A-Za-z]:\\Users\\|\/home\/[A-Za-z0-9._-]+|\b(?:Nextcloud|OneDrive|Dropbox)\b|-at-[a-z0-9.-]+-com\b|claude-logs/i;
    expect(readFileSync(manifestPath, "utf8")).not.toMatch(forbidden);
    expect(
      JSON.stringify(exercises.map((exercise) => target(exercise.id))),
    ).not.toMatch(forbidden);
    for (const exercise of exercises) {
      const exerciseRoot = join(dirname(manifestPath), exercise.bundle);
      const reportText = readFileSync(join(exerciseRoot, "bundle", "report.json"), "utf8");
      const auditText = readFileSync(join(exerciseRoot, "retrofit.json"), "utf8");
      const audit = JSON.parse(auditText);
      const files = sourceFiles(join(exerciseRoot, "bundle", "source"));
      expect(reportText, exercise.id).not.toMatch(forbidden);
      expect(auditText, exercise.id).not.toMatch(forbidden);
      expect(audit.privacy.originalArtifactsCommitted).toBe(false);
      expect(audit.outputs.reportSha256).toBe(sha256(reportText));
      expect(audit.outputs.sourceTreeSha256).toBe(canonicalTreeSha256(files));
    }
  });

  test("uses the final numeric-priority plan and keeps the book's sample CSV", () => {
    const priorityExercise = exercises.find((exercise) => exercise.id === "java-12-04")!;
    expect(priorityExercise.segments.map((segment) => segment.turn)).toEqual([
      29, 30, 32, 33, 34, 36, 38, 39, 40,
    ]);
    expect(priorityExercise.segments.some((segment) => segment.turn === 27 || segment.turn === 28)).toBe(false);
    const example = target("java-12-04");
    expect(example.replay?.workflow?.canonicalPlan).toContain(
      "Numeric category priority + spend-rank comparison",
    );
    const audit = JSON.parse(
      readFileSync(
        join(dirname(manifestPath), priorityExercise.bundle, "retrofit.json"),
        "utf8",
      ),
    );
    // The archive holds a later, uncaptured edit of the sample CSV by the author
    // (different paychecks and categories). It is not replayed: the reader keeps
    // java-12-02's file, which is Code Block 12-9 and gives Fig 12-5's totals.
    expect(audit.corrections).toEqual([]);
    const csv = (id: string) =>
      readFileSync(join(dirname(manifestPath), exercises.find((exercise) => exercise.id === id)!.bundle, "bundle", "source", "sample-data", "sample-transactions.csv"), "utf8");
    for (const id of ["java-12-04", "java-12-05", "java-12-06"]) expect(csv(id), id).toBe(csv("java-12-02"));
    expect(csv("java-12-02")).toContain("2026-08-01,2500.00,August paycheck,Salary");
  });

  test("replays speak to the reader's workspace, not the author's", () => {
    const authorOnly = /farmers-market-app|music-playlist|chapter ?[89]\b|chapter8\/9|--chapter|Maven module per chapter|book example|\.claude\/plans|tooling hiccup/i;
    for (const exercise of exercises) expect(JSON.stringify(target(exercise.id).replay), exercise.id).not.toMatch(authorOnly);
    for (const question of target("java-11-01").replay?.workflow?.questions ?? [])
      expect(question.header, question.id).not.toMatch(/^(?:Initial scop|App interfac)$/);
  });

  test("replays write their logs and scratch files inside the project, not /tmp", () => {
    for (const exercise of exercises) {
      const commands = (target(exercise.id).replay?.events ?? []).flatMap((event) =>
        event.type === "operation" && event.operation.type === "command" ? [event.operation.command.join(" ")] : []);
      for (const command of commands) expect(command, exercise.id).not.toContain("/tmp/");
    }
  });

  test("replays never read the reader's own app data (book run 7, java 12.16)", () => {
    // java-12-04 cat the reader's ~/.personal-finance-app files: a reader without
    // savings goals or obligations got exit 1 and the lesson paused, and the step
    // before printed their private transactions.
    const commands = (value: unknown): string[] => {
      if (Array.isArray(value)) return value.flatMap(commands);
      if (!value || typeof value !== "object") return [];
      const record = value as Record<string, unknown>;
      const own = record.type === "command" && Array.isArray(record.command) ? [(record.command as string[]).join(" ")] : [];
      return [...own, ...Object.values(record).flatMap(commands)];
    };
    for (const exercise of exercises) {
      const all = commands(target(exercise.id).replay);
      expect(all.length, exercise.id).toBeGreaterThan(0);
      for (const command of all) expect(command, exercise.id).not.toMatch(/~\/|\$HOME|personal-finance-app\/data/);
    }
  });

  test("ch12 plans fit their headers and speak to the reader, not the authoring session (book run 7, java 12.17-12.19)", () => {
    const headers = (id: string) => (target(id).replay?.workflow?.questions ?? []).map((question) => question.header);
    expect(headers("java-12-01")).toEqual(["CSV parsing", "Scope"]);
    expect(headers("java-12-03")).toEqual(["Month nav", "YTD location"]);
    // The "August 2026" test-bug question is the authors' aside; the fix is replayed anyway.
    expect(headers("java-12-04")).toEqual(["Layout", "Numbering", "Required?"]);
    for (const exercise of exercises.filter((candidate) => candidate.id.startsWith("java-12-"))) {
      const replay = target(exercise.id).replay!;
      for (const header of headers(exercise.id)) expect(header.length, `${exercise.id} ${header}`).toBeLessThanOrEqual(12);
      // The book prints one prompt per exercise; the authors' follow-ups are narrated, not shown as prompts.
      expect(replay.events?.some((event) => event.type === "status" && event.text.startsWith("Follow-up request")), exercise.id)
        .toBe(false);
      expect(JSON.stringify(replay), exercise.id).not.toMatch(
        /authoritative project checkpoint|checkpoint remains deterministic|first-pass tier version|[Dd]esign agent|Follow-up requests later/,
      );
    }
    const narration = (id: string) => (target(id).replay?.events ?? []).flatMap((event) => event.type === "text" ? [event.text] : []);
    expect(narration("java-12-04").filter((text) => /^Refining|^Simplifying|^Removing/.test(text))).toHaveLength(4);
    expect(narration("java-12-06").filter((text) => /^Extending|^Correcting|^Refining/.test(text))).toHaveLength(3);
    expect(narration("java-12-06")).toContain(
      "Adding a September sample file, sample-data/sample-transactions-sep.csv, so a second month of transactions is available when you try the month selector.",
    );
    expect(target("java-12-06").replay?.prePlanEvents?.map((event) => event.type === "text" ? event.text : "").join(" "))
      .toContain("savings goals, and obligations");
  });

  test("replies don't claim checks on the reader's data or name the authors' month (book run 7, java 12.19)", () => {
    // The replay never reads the reader's data files, and their transactions need not be in August 2026.
    for (const exercise of exercises)
      expect(JSON.stringify(target(exercise.id).replay), exercise.id).not.toMatch(
        /against (your |the )?real data|your real data|real transaction data|August 2026 on the month selector/,
      );
  });

  test("the self-contained build path runs the tests the captured session ran (book run 7, java R.4)", () => {
    const runsTests = (command: string[]) => /\bmvn\b[^|]*\btest\b/.test(command.join(" "));
    const capturedTests = (id: string) =>
      (target(id).replay?.events ?? []).some((event) =>
        event.type === "operation" && event.operation.type === "command" && runsTests(event.operation.command));
    const standaloneTests = (id: string) => {
      const replay = target(id).replay!;
      const operations: ReplayOperation[] = replay.operations;
      let lastWrite = -1;
      operations.forEach((operation, index) => {
        if (operation.type === "write" || operation.type === "edit") lastWrite = index;
      });
      return operations.slice(lastWrite + 1).some((operation) => operation.type === "command" && runsTests(operation.command))
        || (replay.verification?.commands ?? []).some(runsTests);
    };
    const verified = exercises.filter((exercise) => target(exercise.id).replay?.verification).map((exercise) => exercise.id);
    expect(verified).toEqual(["java-12-03", "java-12-04", "java-12-06"]);
    for (const exercise of exercises)
      if (capturedTests(exercise.id)) expect(standaloneTests(exercise.id), exercise.id).toBe(true);
    // Steps that already end in a test command don't run the suite twice.
    for (const id of verified) expect(target(id).replay!.operations.every((operation) => operation.type !== "command"), id).toBe(true);
  });

  test("a file the captured session wrote and then deleted is derivable from the pack (book run 7, java R.4)", () => {
    // java-12-04 writes Priority.java and later removes it with `rm`; the CLI
    // removes such leftovers on the self-contained path from these two lists.
    const replay = target("java-12-04").replay!;
    const finalPaths = new Set(replay.operations.flatMap((operation) => operation.type === "write" ? [operation.path] : []));
    const written = new Set((replay.events ?? []).flatMap((event) =>
      event.type === "operation" && (event.operation.type === "write" || event.operation.type === "edit") ? [event.operation.path] : []));
    expect([...written].filter((path) => !finalPaths.has(path))).toEqual(["src/main/java/com/example/finance/Priority.java"]);
  });

  test("java-11-02 replies don't describe the authors' data file or its goals (book run 7, java 12.19 remainder)", () => {
    // Only the narration is checked: the test sources legitimately name a "Vacation" goal.
    const texts = (target("java-11-02").replay?.events ?? []).flatMap((event) =>
      event.type === "text" ? [event.text] : [],
    );
    expect(texts.length).toBeGreaterThan(0);
    for (const text of texts)
      expect(text).not.toMatch(
        /real data|real-world case|against your data file|`Vacation`|`Celebration`|"Celebration"|Improvement loan|Streaming service/,
      );
    // The reader's own data need not hold two goals, two obligations, an old-format file or a $1000 paycheck
    // target (book run 7, java recheck 4).
    for (const text of texts)
      expect(text).not.toMatch(
        /your two\b|two existing|either obligation|your existing file|\$1000 target/,
      );
  });

  test("recovers the reallocation approval and verifies the new final checkpoint", () => {
    const finalExercise = exercises.at(-1)!;
    expect(finalExercise.id).toBe("java-12-06");
    expect(finalExercise.segments.map((segment) => segment.turn)).toEqual([43, 45, 47, 49]);
    const example = target(finalExercise.id);
    expect(example.replay?.workflow?.canonicalPlan).toContain(
      "Reallocation preview: category cut",
    );
    const audit = JSON.parse(
      readFileSync(
        join(dirname(manifestPath), finalExercise.bundle, "retrofit.json"),
        "utf8",
      ),
    );
    expect(audit.source.approvalRecovery).toEqual({
      method: "exit-plan-mode-already-ended",
      turn: 43,
      resultSha256: "248f9072b6f6cc23977a2c7d35574811aaf9bc288391225097c7e0d4b181c77f",
    });
    expect(audit.checkpoint.canonicalTreeSha256).toBe(
      "6ae40356315c8b02bfcb802abbd771a757661b2972a8c1338cf0516f25af9ee0",
    );
    expect(audit.corrections).toEqual([
      {
        path: "sample-data/sample-transactions-sep.csv",
        afterSha256: "a2a4492c569d3449d12df0d705871cd313323f52b658300a4753947196fd0855",
      },
    ]);
  });

  test("normalizes contribution dates so every historical checkpoint remains testable", () => {
    for (const exercise of exercises) {
      const exerciseRoot = join(dirname(manifestPath), exercise.bundle);
      const service = readFileSync(
        join(
          exerciseRoot,
          "bundle",
          "source",
          "src/main/java/com/example/finance/SavingsGoalService.java",
        ),
        "utf8",
      );
      const audit = JSON.parse(readFileSync(join(exerciseRoot, "retrofit.json"), "utf8"));
      expect(service, exercise.id).toContain(
        "goalContributionRepository.add(dateWithinMonth(month), goalName, amount);",
      );
      expect(service, exercise.id).toContain("private LocalDate dateWithinMonth(YearMonth month)");
      expect(service, exercise.id).not.toContain(
        "goalContributionRepository.add(LocalDate.now(), goalName, amount);",
      );
      expect(audit.normalizations.length, exercise.id).toBeGreaterThan(0);
    }
  });
});
