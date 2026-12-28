// A call that has `ms` to answer. `call` reads what it needs of the answer before it returns, so
// the limit covers the body too, and the timer is cleared the moment the answer is in.
export const answerWithin = async <T>(ms: number, call: (signal: AbortSignal) => Promise<T>): Promise<T> => {
  const limit = new AbortController();
  const timer = setTimeout(
    () => limit.abort(new DOMException(`no answer within ${ms / 1000} seconds`, "TimeoutError")),
    ms,
  );
  try {
    return await call(limit.signal);
  } finally {
    clearTimeout(timer);
  }
};
