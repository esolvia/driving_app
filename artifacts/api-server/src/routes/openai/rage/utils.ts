/**
 * Backward-compatible helper surface for older rage route imports.
 *
 * Production routes should import the focused modules directly so a malformed
 * compatibility barrel cannot disable every rage endpoint.
 */
export * from "./guards";
export * from "./transcription";
export * from "./tts";