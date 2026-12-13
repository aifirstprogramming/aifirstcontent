/**
 * Types for AI First book content.
 *
 * Two layers:
 *  - `Raw*` mirrors the on-disk JSON in books/ exactly, warts and all
 *    (notably `response` being either a string or an array of lines).
 *  - `Book` / `Chapter` / `Example` / `Step` is the normalized shape every
 *    consumer works with, produced by loader.ts.
 */

// ---------------------------------------------------------------------------
// On-disk shape
// ---------------------------------------------------------------------------

/** A response is authored either as one string or as an array of lines. */
export type RawResponse = string | string[];

export interface ReplayToolDisplay {
  toolName: string;
  description?: string;
  command?: string;
}

interface ReplayOperationBase {
  /** Sanitized authoring-time tool metadata used only for faithful playback. */
  display?: ReplayToolDisplay;
}

export type ReplayOperation =
  | (ReplayOperationBase & { type: "write"; path: string; content: string })
  | (ReplayOperationBase & { type: "edit"; path: string; oldText: string; newText: string; replaceAll?: boolean })
  | (ReplayOperationBase & { type: "read"; path: string })
  | {
      type: "command";
      display?: ReplayToolDisplay;
      /** Cross-platform argv used instead of the captured shell command. */
      portableCommand?: string[];
      command: string[];
      cwd?: string;
      env?: Record<string, string>;
      stdin?: string;
      timeoutMs?: number;
      expectedTimeout?: boolean;
      /** Skip an optional GUI launch when no graphical session is available. */
      graphical?: boolean;
      /** Required when a command is allowed to run before plan approval. */
      readOnly?: boolean;
      expectedExitCode?: number;
      expectedStdout?: string;
      expectedStderr?: string;
    };

export type ReplayEvent =
  | { type: "text"; text: string }
  | { type: "status"; text: string; display?: ReplayToolDisplay }
  | { type: "operation"; operation: ReplayOperation };

export interface PlanOption {
  /** Stable machine id stored in workflow and progress metadata. */
  id: string;
  label: string;
  description: string;
  /** Optional source-authored detail shown when the option is selected. */
  preview?: string;
}

export interface PlanBookDefault {
  /** Stable question-local id used by canonicalAnswers. */
  id: string;
  /** Exact free-form Other response captured from the book's source session. */
  text: string;
}

export interface PlanQuestion {
  id: string;
  question: string;
  header: string;
  options: PlanOption[];
  /** Immutable captured Other response used by the canonical book path. */
  bookDefault?: PlanBookDefault;
  /** Adjacent questions with the same group are shown in one native dialog. */
  group?: string;
  /** Ask only when every earlier answer here matches. */
  when?: Record<string, string>;
}

export interface PlanVariant {
  id: string;
  /** Complete answer vector for every question applicable to this path. */
  answers: Record<string, string>;
  plan: string;
  operations: ReplayOperation[];
  commentary?: string[];
  events?: ReplayEvent[];
}

export interface PlanInterlude {
  /** Run after this question is answered and before planning advances. */
  afterQuestion: string;
  /** Only read-only operations are permitted before plan approval. */
  events: ReplayEvent[];
}

export interface PlanWorkflow {
  questions: PlanQuestion[];
  /** The choices used by the printed book and canonical replay. */
  canonicalAnswers: Record<string, string>;
  canonicalPlan: string;
  /** Captured read-only work between question groups and plan approval. */
  interludes?: PlanInterlude[];
  /** Optional deterministic alternatives available without an LLM. */
  variants?: PlanVariant[];
}

/**
 * Checks a self-contained (standalone) replay runs after writing the final
 * files. The captured session's own test runs carry timing-dependent output
 * and live only in its events, so without this the standalone path showed no
 * test result at all (book run 7, java R.4). Each command must exit 0; its
 * output is shown but not compared.
 */
export interface ReplayVerification {
  commands: string[][];
}

export interface Replay {
  /** Captured Showtail prompt that starts this replay. */
  prompt?: string;
  /** Exercise scaffold that matches the workspace where this replay was captured. */
  initialState?: { fromExercise: string };
  /** Ordered trusted operations to apply in the learner workspace. */
  operations: ReplayOperation[];
  /** Captured text shown around the operations, in display order. */
  commentary?: string[];
  /** Read-only captured activity that occurred before planning questions. */
  prePlanEvents?: ReplayEvent[];
  /** Ordered post-approval transcript. Preferred over parallel commentary/operations. */
  events?: ReplayEvent[];
  /** Captured final response after the last operation succeeds. */
  completionText?: string;
  /** Compact playback keeps milestones while executing the trusted snapshot once. */
  playback?: {
    mode: "captured" | "compact";
    phases?: string[];
  };
  /** Interactive planning that must finish before replay operations begin. */
  workflow?: PlanWorkflow;
  /** Verification the standalone replay runs after `operations`; absent in older packs. */
  verification?: ReplayVerification;
  /** Authoring provenance used for safe, idempotent Showtail re-imports. */
  source?: {
    kind: "showtail";
    reportSha256: string;
    generatedAt: string;
    turnIndex: number;
    sessionId?: string;
  };
}

export interface RawPromptStep {
  id: string;
  prompt: string;
  response: RawResponse;
  /**
   * Sample input for an exercise that reads stdin.
   *
   * Required for interactive exercises (enforced by scripts/validate.ts) because
   * an assistant cannot type into a running program — Claude Code's `!` prefix
   * does not attach an interactive stdin. Without a sample, those exercises
   * could never be completed through an assistant at all.
   */
  stdin?: string;
  explanation?: Explanation;
  scaffold?: Scaffold;
  execution?: Execution;
  /** See Step.expectsException. */
  expectsException?: boolean;
  /** See RawExample.bookCode. */
  bookCode?: BookCode;
  replay?: Replay;
}

/**
 * A deliberate difference from the code the book prints. The manuscript scraper
 * keeps ours as long as the book's listing still hashes to `sha256` (of its
 * codeKey-normalized text); if the book changes, the drift is reported again.
 */
export interface BookCode {
  sha256: string;
  reason: string;
}

/**
 * An example is authored in one of two forms: a single prompt/response pair, or
 * a `prompts` array of progressive steps (each step typically modifies the
 * previous one's output).
 */
/**
 * How runnable an example is, which decides how a runner can execute it.
 *
 * Later chapters teach Maven projects, classes with no entry point, and JUnit
 * tests. Those are not single files that can be run, and pretending otherwise
 * would break the rule that an exercise is complete only when it ran.
 */
export type Kind = "program" | "class" | "test" | "snippet" | "project";

/**
 * Publication state. Absent means published.
 *
 * `draft`    imported from a manuscript but not yet explained or proved to run.
 * `retired`  no longer in the book. Kept so a learner's existing progress entry
 *            still refers to something, but not served.
 */
export type Status = "draft" | "retired";

/**
 * A pre-computed walkthrough of an exercise's code.
 *
 * Stored in the pack rather than generated when a reader asks, for two reasons: an
 * explanation that changes wording every time undermines the promise that the tool
 * agrees with the printed book, and the VS Code extension has no model available to
 * generate one at all.
 */
export interface Explanation {
  summary: string;
  /** Only the lines worth commenting on, in source order. */
  lines: { code: string; text: string }[];
  /** Human-readable note on how to run it. */
  run?: string;
}

/**
 * Extra files that make a non-runnable example runnable.
 *
 * The response is never modified -- it stays byte-exact to the printed page -- so a
 * class with no entry point, or a fragment that needs surrounding code, gets what it
 * needs from here instead.
 */
export interface Scaffold {
  files: ScaffoldFile[];
  /** Shared project directory, relative to the learner's book workspace. */
  projectRoot?: string;
  /** Where the printed response belongs inside projectRoot. */
  responsePath?: string;
  /** Standalone filename for a project response that is not a source file. */
  responseFile?: string;
  /** Generated files from incompatible later checkpoints to remove safely. */
  clean?: string[];
}

export type ExecutionMode = "compile" | "test" | "run" | "build";

/** How an exercise proves completion, independently of how its files are scaffolded. */
export interface Execution {
  mode: ExecutionMode;
  /** Explicit commands, used instead of language-level inference. */
  commands?: string[][];
  /** Scaffold-provided driver used when the response itself is not executable. */
  entrypoint?: string;
  /** Present only when the final command launches a reader-facing program. */
  launch?: { surface: "terminal" | "external" };
}

export interface ScaffoldFile {
  path: string;
  content?: string;
  /** Binary file contents encoded for JSON-based and embedded content packs. */
  contentBase64?: string;
  /** Reuse another exercise's response, so the two cannot drift apart. */
  fromExercise?: string;
  /**
   * The book prints this file as a second listing for the same prompt (Java CB 8-17's
   * EmergencyRoomApp after CB 8-16's Patient). The response stays the first listing;
   * IDE surfaces offer this file alongside it, because the reader needs it to run the
   * example. Only set on files with inline `content`.
   */
  printed?: boolean;
}

/** A package that must be importable before a Python exercise starts. */
export interface PythonPackageDependency {
  kind: "python-package";
  /** Distribution name passed to pip, for example "Pillow". */
  package: string;
  /** Module imported to verify availability, for example "PIL". */
  module: string;
}

/** An executable that must be available before an exercise replay starts. */
export interface SystemCommandDependency {
  kind: "system-command";
  /** Human-readable package/tool name, for example "Maven". */
  package: string;
  /** Executable resolved on PATH, for example "mvn". */
  command: string;
}

/** Tagged so future language ecosystems can add dependency kinds compatibly. */
export type Dependency = PythonPackageDependency | SystemCommandDependency;

export interface RawExample {
  id: string;
  title: string;
  description?: string;
  kind?: Kind;
  status?: Status;
  prompt?: string;
  response?: RawResponse;
  prompts?: RawPromptStep[];
  /** Sample input; see RawPromptStep.stdin. */
  stdin?: string;
  explanation?: Explanation;
  scaffold?: Scaffold;
  execution?: Execution;
  dependencies?: Dependency[];
  /** See Step.expectsException. */
  expectsException?: boolean;
  /**
   * Id of an earlier exercise whose file this one rewrites in place, because the
   * book asks the reader to change that code rather than start a new file (Java
   * CB 2-17 rewrites CB 2-16's WelcomeNameInput.java). Both then share one file,
   * so neither gets its own directory for the shared name.
   */
  rewrites?: string;
  /**
   * False when the book prints no prompt for this exercise; its prompt was
   * written for the tool. The manuscript scraper then keeps the exercise
   * instead of proposing to retire it as absent from the book.
   */
  bookPrompt?: false;
  /** See BookCode. */
  bookCode?: BookCode;
  replay?: Replay;
}

export interface RawChapter {
  title: string;
  goal?: string;
  examples: RawExample[];
}

export interface RawSection {
  title: string;
  chapters: RawChapter[];
}

export interface RawBook {
  title: string;
  /**
   * Short id prefix for this book's exercises, e.g. "py" in py-2-06.
   *
   * Declared rather than inferred: more books are in the pipeline, and their
   * identity should not be knowledge encoded in a filename regex in two repos.
   */
  tag: string;
  language: Language;
  sections: RawSection[];
}

// ---------------------------------------------------------------------------
// Normalized shape
// ---------------------------------------------------------------------------

/**
 * Language ids match VS Code's, since the extension filters on them.
 *
 * Open rather than a closed union: the series is adding books, and a new one
 * should need content and a release, not a type change in two repos. The named
 * members still give autocomplete for the languages published today.
 */
export type Language = "python" | "java" | (string & {});

/**
 * One prompt and its canonical response — the atomic unit an agent reproduces.
 *
 * For a single-prompt example the step's id equals the example's id, so callers
 * never need to special-case the two authored forms.
 */
export interface Step {
  id: string;
  prompt: string;
  /** Canonical response, always a single string (arrays joined with "\n"). */
  response: string;
  language: Language;
  /** 1-based position within the parent example. */
  index: number;
  /** Total steps in the parent example; 1 for single-prompt examples. */
  total: number;
  exampleId: string;
  /**
   * True when the response reads from stdin, so a runner must supply input or
   * attach a terminal. Derived from the code, not authored.
   */
  interactive: boolean;
  /** Authored sample input, present whenever `interactive` is true. */
  stdin?: string;
  /** Pre-computed walkthrough; see Explanation. */
  explanation?: Explanation;
  /** Extra files needed to run this step; see Scaffold. */
  scaffold?: Scaffold;
  /** Normalized completion and launch behavior. */
  execution: Execution;
  /** Exercise-level prerequisites copied onto every normalized step. */
  dependencies?: Dependency[];
  /**
   * The code throws on purpose, to demonstrate an error, so a non-zero exit is the
   * expected outcome. A runner must not treat that as failure -- Chapter 4's coffee
   * examples end with a call the book itself comments as "will throw".
   */
  expectsException?: boolean;
  replay?: Replay;
}

/** A titled example from the book. This is the unit learner progress is tracked against. */
export interface Example {
  id: string;
  title: string;
  description?: string;
  language: Language;
  /** Always at least one step. */
  steps: Step[];
  /** True when authored with a `prompts` array of progressive steps. */
  multiStep: boolean;
  /** True when any step reads stdin. */
  interactive: boolean;
  kind: Kind;
  /** Absent when published; see Status. */
  status?: Status;
  /** See RawExample.rewrites. */
  rewrites?: string;
  scaffold?: Scaffold;
  dependencies?: Dependency[];
  /**
   * Subdirectory to write this exercise into, when its filename is shared with
   * another exercise. Absent for the common case of a name used once.
   *
   * See `exercisePath`: several exercises in a chapter deliberately evolve one
   * file, and in Java the filename is not ours to choose at all.
   */
  dir?: string;
  bookId: string;
  /** Short book id prefix, e.g. "py". Used to scope commands to one book. */
  bookTag: string;
  bookTitle: string;
  sectionTitle: string;
  chapterTitle: string;
  chapterNumber: number;
}

export interface Chapter {
  title: string;
  number: number;
  goal?: string;
  examples: Example[];
}

export interface Section {
  title: string;
  chapters: Chapter[];
}

export interface Book {
  /** Slug derived from the filename, e.g. "ai-first-python-programming". */
  id: string;
  /** Short id prefix used by this book's exercises, e.g. "py". */
  tag: string;
  title: string;
  language: Language;
  sections: Section[];
}

/** Everything loaded, plus flat indexes for lookup. */
export interface Content {
  books: Book[];
  /** All examples, in book -> section -> chapter -> example order. */
  examples: Example[];
  /** All steps, in the same document order. Matching runs over these. */
  steps: Step[];
  /** Content pack version, when the pack declares one. */
  version?: string;
}
