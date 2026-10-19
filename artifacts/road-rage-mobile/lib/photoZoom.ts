export interface PhotoZoomTranslationInput {
  previousScale: number;
  nextScale: number;
  focalX: number;
  focalY: number;
  translateX: number;
  translateY: number;
  viewportWidth: number;
  viewportHeight: number;
}

export interface PhotoZoomTranslation {
  x: number;
  y: number;
}

/**
 * Preserves the image point below a pinch focal point while the scale changes.
 * Translations use the image's center as their origin.
 */
export function getFocalZoomTranslation({
  previousScale,
  nextScale,
  focalX,
  focalY,
  translateX,
  translateY,
  viewportWidth,
  viewportHeight,
}: PhotoZoomTranslationInput): PhotoZoomTranslation {
  'worklet';

  // Avoid a needless translation shift when the scale is already clamped.
  if (nextScale === previousScale) {
    return { x: translateX, y: translateY };
  }

  const ratio = nextScale / previousScale;
  const rawX = focalX - ratio * (focalX - translateX);
  const rawY = focalY - ratio * (focalY - translateY);
  const maxX = (viewportWidth * (nextScale - 1)) / 2;
  const maxY = (viewportHeight * (nextScale - 1)) / 2;

  return {
    x: Math.min(maxX, Math.max(-maxX, rawX)),
    y: Math.min(maxY, Math.max(-maxY, rawY)),
  };
}