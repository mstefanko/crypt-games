import type { Lobby } from "../protocol";

export function courtWatchers(lobby: Lobby, inQueueOrder = true) {
  const positions = new Map(lobby.queue?.map((id, index) => [id, index + 1]));
  const viewers = (lobby.spectators ?? []).map(viewer => ({
    ...viewer,
    position: positions.get(viewer.id),
  }));
  return inQueueOrder ? viewers.sort((a, b) =>
    (a.position ?? Number.MAX_SAFE_INTEGER) - (b.position ?? Number.MAX_SAFE_INTEGER)) : viewers;
}

export function watcherStatus(viewer: ReturnType<typeof courtWatchers>[number]) {
  const waiting = viewer.position === undefined ? "Queued" : `Queued #${viewer.position}`;
  if (viewer.queued) return viewer.connected ? waiting : `${waiting} · Reconnecting`;
  return viewer.connected ? "Watching" : "Reconnecting";
}

export function watcherCount(count: number) {
  return `${count} watching`;
}

export function renderCourtWatchers(lobby: Lobby, participantId: string | null) {
  const viewers = courtWatchers(lobby);
  const section = document.createElement("section");
  section.className = "court-watchers";
  section.setAttribute("aria-label", "Court watchers");
  const heading = document.createElement("strong");
  heading.textContent = watcherCount(viewers.length);
  section.append(heading);
  if (viewers.length) {
    const list = document.createElement("ul");
    for (const viewer of viewers) {
      const row = document.createElement("li");
      row.textContent = `${viewer.name}${viewer.id === participantId ? " (you)" : ""} · ${watcherStatus(viewer)}`;
      list.append(row);
    }
    section.append(list);
  }
  return section;
}
