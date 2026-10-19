import { formatDistance, formatDuration } from './nav';
import { CLEAN_RUN_MAX_SCORE, type TripSummary } from './tripHistory';
import { grade } from './tripGrade';

/** Build the text fallback used when a Trip Report Card cannot be shared as an image. */
export function buildTripReportShareText(trip: TripSummary): string {
  const { letter } = grade(trip.rageScore);
  const isClean = Boolean(trip.cleanRun);
  const isWalking = trip.travelMode === 'walking';
  const badDayLine = trip.hadBadDay ? `\n😤 Bad Day Mode was on — Rager went easy` : '';
  const cleanBadge = isClean
    ? `\n✓ CLEAN RUN — Score ≤${CLEAN_RUN_MAX_SCORE}. Zero wrong turns. Zero speeding. Rager is speechless.`
    : '';

  return (
    `🤬 Shotgun Navigator Trip Report\n` +
    `Destination: ${trip.destinationName || 'Unknown destination'}\n` +
    `Distance: ${formatDistance(trip.distanceMeters)} · Time: ${formatDuration(trip.durationSeconds)}\n` +
    `Rage Score: ${trip.rageScore}/100 (Grade: ${letter})${cleanBadge}\n` +
    `Wrong turns: ${trip.wrongTurns}${isWalking ? '' : ` · Speeding: ${trip.speedingEvents}x`}${badDayLine}\n\n` +
    `Rager says: "${trip.finalVerdict}"`
  );
}