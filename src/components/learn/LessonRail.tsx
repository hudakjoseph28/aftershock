"use client";

import styles from "./learn.module.css";

export const LESSON_STEPS = [
  { id: "connect", label: "Connect" },
  { id: "fund", label: "Get test SOL" },
  { id: "launch", label: "Launch" },
  { id: "buy", label: "Buy" },
  { id: "send", label: "Send" },
  { id: "sell", label: "Sell" },
  { id: "finish", label: "Finish" },
] as const;

export type LessonStepId = (typeof LESSON_STEPS)[number]["id"];

type LessonRailProps = {
  current: LessonStepId;
  completed: Record<LessonStepId, boolean>;
  unlocked: Record<LessonStepId, boolean>;
  onSelect: (step: LessonStepId) => void;
};

export function LessonRail({ current, completed, unlocked, onSelect }: LessonRailProps) {
  return (
    <nav className={styles.rail} aria-label="Lesson">
      <ol>
        {LESSON_STEPS.map((step, index) => {
          const isCurrent = current === step.id;
          const isDone = completed[step.id];
          const canOpen = unlocked[step.id];
          const state = isDone ? "Completed" : isCurrent ? "Current" : "Upcoming";
          return (
            <li key={step.id}>
              <button
                type="button"
                className={`${styles.stepBtn} ${isCurrent ? styles.stepCurrent : ""} ${
                  isDone ? styles.stepDone : ""
                }`}
                aria-current={isCurrent ? "step" : undefined}
                disabled={!canOpen}
                onClick={() => onSelect(step.id)}
              >
                <span aria-hidden="true">{isDone ? "✓" : index + 1}</span>
                <span>
                  {step.label}
                  <span className={styles.caption}> · {state}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
