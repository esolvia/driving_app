/**
 * Trip grade helpers — pure functions with no React Native dependency.
 * Exported for unit tests and used by TripReportCard.
 */

/**
 * Trip Report Card grade helper.
 * Spec thresholds: 0–10=A, 11–30=B, 31–50=C, 51–75=D, 76+=F
 * Extracted so it can be unit-tested independently of React Native.
 */
export interface Grade {
  letter: string;
  color: string;
}

/** Grade the driver per spec thresholds: 0–10=A, 11–30=B, 31–50=C, 51–75=D, 76+=F */
export function grade(score: number): Grade {
  if (score <= 10) return { letter: 'A', color: '#22c55e' };
  if (score <= 30) return { letter: 'B', color: '#84cc16' };
  if (score <= 50) return { letter: 'C', color: '#f59e0b' };
  if (score <= 75) return { letter: 'D', color: '#f97316' };
  return              { letter: 'F', color: '#ef4444' };
}
