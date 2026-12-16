// What a single-key shortcut sees in a keydown, or nothing when the key belongs to the page: a
// modified key, a key typed into a field, a menu or a dialog, or Enter on something that takes it.
export const singleKey = (event: KeyboardEvent): string | undefined => {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
  const target = event.target;
  if (target instanceof HTMLElement) {
    if (target.isContentEditable || target.closest('textarea, select, [role="dialog"], [role="menu"]')) return;
    if (target instanceof HTMLInputElement && !["checkbox", "radio", "button", "submit"].includes(target.type)) return;
    if (event.key === "Enter" && target.closest("button, a[href], input, summary")) return;
  }
  return /^[a-z]$/i.test(event.key) ? `${event.shiftKey ? "Shift+" : ""}${event.key.toLowerCase()}` : event.key;
};
