// Original two-tone glyphs drawn on a 24-unit grid. The first path is the
// silhouette, the second the contrasting motion trail or detail.
const art = {
  throw: ["M23 8a7 7 0 1 1-14 0 7 7 0 1 1 14 0M1 20l7-8 2 3zM7 23l5-7 3 1z", "M11 9a5 5 0 0 1 6-6l-1 2a3 3 0 0 0-3 3zM1 14l6-6v3z"],
  pack: ["M18 10a6 6 0 1 1-12 0 6 6 0 1 1 12 0M1 11l4 4 5 3v4l-6-3zM23 11l-4 4-5 3v4l6-3z", "M8 10a4 4 0 0 1 5-4l-1 2a2 2 0 0 0-2 2zM1 6l2-1 1-3 1 3 2 1-2 1-1 2-1-2z"],
  fire: ["M11 1q2 6-3 11L6 7Q-2 20 11 23q15-1 8-17l-3 5Q17 5 11 1", "M12 12q-1 3-3 5-3 4 3 6 7-1 0-11"],
  fake: ["M1 22Q6 9 16 8V4l7 6-7 6v-4Q7 12 1 22", "M2 16L6 7 3 6l8-5 1 7-3-1zM16 19l2-2 2 2-2 2z"],
  duck: ["M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0M4 22l2-5 4-1h4l4 1 2 5z", "M5 1l7 4 7-4v4l-7 4-7-4z"],
  dive: ["M20 9a3 3 0 1 1-6 0 3 3 0 1 1 6 0M1 17l8-6 5 1 9 3-1 2-10-1-5 3H2l6-4z", "M1 9l10-3-1 3zM8 21l14-2v2z"],
  slide: ["M9 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0M3 9l4-1 5 6 9-3 2 3-12 5-5-5-3 4H1z", "M1 22l21-4v3zM13 10l4-5 2 2z"],
  jump: ["M12 1l10 10h-6v6H8v-6H2z", "M5 14l2 5-2 2zM19 14v7l-2-2zM10 19h4l-2 5z"],
  pass: ["M1 10h13V5l9 7-9 7v-5H1z", "M4 6h7v2H4zM4 16h7v2H4z"],
  dash: ["M10 3h6l7 9-7 9h-6l7-9z", "M1 5h6l6 7-6 7H1l6-7z"],
  poke: ["M2 3l3-1 7 15h9l1 4H10z", "M15 13q3-2 7 0v3h-7z"],
  check: ["M12 1l10 4-1 8q-2 6-9 10-7-4-9-10L2 5z", "M12 4l7 3-1 6q-1 3-6 6z"],
  switch: ["M2 5h13V1l7 6-7 6V9H2z", "M22 19H9v4l-7-6 7-6v4h13z"],
  catch: ["M1 10l3 1 4 5 3 1v6l-7-5zM23 10l-3 1-4 5-3 1v6l7-5z", "M18 8a6 6 0 1 1-12 0 6 6 0 1 1 12 0"],
  revive: ["M9 2h6v7h7v6h-7v7H9v-7H2V9h7z", "M11 4h2v7h7v2h-9z"],
  strike: ["M14 1l-2 8h9L8 23l2-9H3z", "M3 2l4 4-2 2zM21 22l-5-4 2-2z"],
} as const;
export type MoveIcon = keyof typeof art;

export function moveIcon(icon: MoveIcon) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  art[icon].forEach((d, index) => {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("fill", index ? "var(--move-accent, #ffce69)" : "currentColor");
    path.setAttribute("d", d);
    svg.append(path);
  });
  return svg;
}
