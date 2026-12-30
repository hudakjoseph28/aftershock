export const LEARN_STEPS = [
  { id: "connect", label: "Connect" },
  { id: "fund", label: "Get test SOL" },
  { id: "launch", label: "Launch" },
  { id: "buy", label: "Buy" },
  { id: "send", label: "Send" },
  { id: "sell", label: "Sell" },
  { id: "finish", label: "Finish" },
] as const;

export type LearnStepId = (typeof LEARN_STEPS)[number]["id"];
export type StepState = "completed" | "current" | "upcoming";

type LessonRailProps = {
  current: LearnStepId;
  completed?: LearnStepId[];
};

function stateFor(
  id: LearnStepId,
  current: LearnStepId,
  completed: LearnStepId[],
): StepState {
  if (id === current) return "current";
  if (completed.includes(id)) return "completed";
  return "upcoming";
}

export function LessonRail({ current, completed = [] }: LessonRailProps) {
  return (
    <nav
      aria-label="Lesson"
      className="rounded-[18px] border border-line bg-surface p-4 lg:w-[220px]"
    >
      <ol className="flex gap-2 overflow-x-auto lg:flex-col lg:gap-1">
        {LEARN_STEPS.map((step, index) => {
          const state = stateFor(step.id, current, completed);
          const clickable = state !== "upcoming";
          return (
            <li key={step.id}>
              <div
                className={`flex min-h-11 items-center gap-3 rounded-[12px] px-3 py-2 ${
                  state === "current"
                    ? "border-l-2 border-cobalt bg-cobalt-wash text-cobalt"
                    : "border-l-2 border-transparent"
                }`}
                aria-current={state === "current" ? "step" : undefined}
              >
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[12px] font-medium ${
                    state === "completed"
                      ? "bg-green-wash text-green"
                      : state === "current"
                        ? "bg-cobalt text-surface"
                        : "border border-line-strong text-ink-muted"
                  }`}
                  aria-hidden="true"
                >
                  {state === "completed" ? "✓" : index + 1}
                </span>
                <span
                  className={`whitespace-nowrap text-[14px] font-medium ${
                    state === "upcoming" ? "text-ink-muted" : "text-ink"
                  } ${state === "current" ? "text-cobalt" : ""}`}
                >
                  {step.label}
                </span>
                <span className="sr-only">
                  {state === "completed"
                    ? "Completed"
                    : state === "current"
                      ? "Current"
                      : "Upcoming"}
                  {clickable ? "" : ", locked"}
                </span>
              </div>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
