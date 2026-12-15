// A pane the viewer resizes by dragging its edge, or with the arrow keys on that edge.
// The width and the collapsed state persist per viewer in localStorage, under
// `fabric-<name>-width` and `fabric-<name>` ("collapsed" or "open").
// The head script in astro.config.mjs restores the site's panes before the first paint.

export const STEP = 16;

export const storedWidth = (name: string): number | undefined => {
  const width = Number(localStorage.getItem(`fabric-${name}-width`));
  return width > 0 ? width : undefined;
};

export const storedCollapsed = (name: string): boolean => localStorage.getItem(`fabric-${name}`) === "collapsed";

export const storeCollapsed = (name: string, collapsed: boolean) =>
  localStorage.setItem(`fabric-${name}`, collapsed ? "collapsed" : "open");

type Resize = {
  name: string;
  // The edge the handle sits on: "end" grows the pane to the right, "start" to the left.
  edge: "start" | "end";
  min: number;
  max: () => number;
  width: () => number;
  apply: (width: number) => void;
};

// Wires a handle (role="separator") to its pane. Returns the cleanup for React.
export function resizable(handle: HTMLElement, { name, edge, min, max, width, apply }: Resize): () => void {
  const sign = edge === "end" ? 1 : -1;
  const clamp = (w: number) => Math.round(Math.min(Math.max(w, min), Math.max(min, max())));
  const set = (w: number) => {
    apply(w);
    handle.setAttribute("aria-valuenow", String(w));
  };
  const save = () => localStorage.setItem(`fabric-${name}-width`, String(clamp(width())));

  handle.setAttribute("aria-valuemin", String(min));
  handle.setAttribute("aria-valuenow", String(Math.round(width())));

  const down = (event: PointerEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = width();
    handle.setPointerCapture(event.pointerId);
    document.documentElement.dataset.resizing = "";
    const move = (e: PointerEvent) => set(clamp(startWidth + sign * (e.clientX - startX)));
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      delete document.documentElement.dataset.resizing;
      save();
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  };
  const key = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -STEP, ArrowRight: STEP }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    set(clamp(width() + sign * step));
    save();
  };
  handle.addEventListener("pointerdown", down);
  handle.addEventListener("keydown", key);
  return () => {
    handle.removeEventListener("pointerdown", down);
    handle.removeEventListener("keydown", key);
  };
}
