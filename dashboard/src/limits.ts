// The contract's ceiling on a message body (`maxMessageBody` in typespec/main.tsp), which the API
// refuses past. The box says so before sending rather than after.
export const MAX_MESSAGE_BYTES = 32_768;
export const MAX_INBOX_MESSAGE_BYTES = 4_096;
export const PM_COUNT_LIMIT = 100;
