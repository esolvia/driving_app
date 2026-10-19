export * from "./generated/api";
export * from "./generated/types";
export * from "./sanitization";

// Back-compat alias: older server/test code imports this SCREAMING name for
// the generated content max. Keep it pointing at the generated constant.
export { sendRageMessageBodyContentMax as SEND_RAGE_MESSAGE_CONTENT_MAX_CHARS } from "./generated/api";
