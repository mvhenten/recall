import { answerWithin } from "../../../src/answer-within.ts";

export const CALL_LIMIT_MS = 15_000;

// The answer goes on as fetch gave it, since a lapsed sign-in is told by its type. Reading a clone
// of it to the end holds the body to the limit too.
export const limitedFetch = (request: Request): Promise<Response> =>
  answerWithin(CALL_LIMIT_MS, async (signal) => {
    const response = await fetch(request, { signal: AbortSignal.any([request.signal, signal]) });
    await response.clone().arrayBuffer();
    return response;
  });
