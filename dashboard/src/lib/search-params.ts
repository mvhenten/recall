// Every page's state lives in its address, as plain query parameters, so a filtered list or a
// search is a link. A parameter left blank is a parameter not given, and one given more than once,
// such as the Memory page's tag and type filters, is kept as every value it was given.
export type Search = Record<string, string | string[] | undefined>;

// One value of a parameter, for the pages that take one.
export const one = (value: string | string[] | undefined): string =>
  Array.isArray(value) ? (value[0] ?? "") : (value ?? "");

// Every value of a parameter.
export const all = (value: string | string[] | undefined): string[] =>
  (Array.isArray(value) ? value : value === undefined ? [] : [value]).filter((given) => given !== "");

export const parseSearch = (search: string): Search => {
  const params = new URLSearchParams(search);
  return Object.fromEntries(
    [...new Set(params.keys())].map((key) => {
      const values = params.getAll(key);
      return [key, values.length === 1 ? (values[0] ?? "") : values];
    }),
  );
};

export const stringifySearch = (search: Record<string, unknown>): string => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) {
    for (const given of [value].flat()) if (typeof given === "string" && given !== "") params.append(key, given);
  }
  const text = params.toString();
  return text === "" ? "" : `?${text}`;
};

export const searchOf = (raw: Record<string, unknown>): Search =>
  Object.fromEntries(
    Object.entries(raw).filter(
      (entry): entry is [string, string | string[]] =>
        typeof entry[1] === "string" ||
        (Array.isArray(entry[1]) && entry[1].every((given) => typeof given === "string")),
    ),
  );
