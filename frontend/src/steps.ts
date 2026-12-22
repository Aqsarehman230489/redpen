import type { Quiz } from "./api";

/** Which of the four marking steps are finished for this quiz. */
export function stepsDone(quiz: Quiz | null): boolean[] {
  if (!quiz) return [false, false, false, false];
  return [
    quiz.questions.length > 0,
    quiz.sheets > 0,
    quiz.sheets > 0 && quiz.processed >= quiz.sheets,
    quiz.finalized,
  ];
}
