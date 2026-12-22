// Cómo salen las referencias, las tolerancias y los errores típicos: docs/simulacion.md.

export { UNIT_PREFIXES, formatValue, naturalPrefix, parseAnswer } from "./exercise/format";
export type {
  Band,
  DmmMeas,
  Exercise,
  ExerciseSetup,
  GenSetup,
  Mistake,
  Reference,
  Task,
  TaskSpec,
  Unit,
  Verdict,
  VerdictKind,
} from "./exercise/format";
export { MAX_ATTEMPTS, TASK_POINTS, ExerciseSession, benchNotes, exerciseKey, judge, parseExerciseKey, referenceFor, summaryText } from "./exercise/grade";
export type { Attempt, TaskState } from "./exercise/grade";
export { EXERCISE_CIRCUITS, applyExercise, generateExercise, setupText } from "./exercise/templates";
