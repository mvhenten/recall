// The days a zoomed time chart shows: those of the page's days that fall inside the range the
// address names. A range that holds none of them, or names no range at all, shows every day.
export const daysInRange = (days: readonly string[], from: string, to: string): string[] => {
  const inside = days.filter((day) => (from === "" || day >= from) && (to === "" || day <= to));
  return inside.length === 0 ? [...days] : inside;
};
