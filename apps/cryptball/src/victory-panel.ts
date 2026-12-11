import { SNOWBALL_UNIFORMS } from "../sim/snowball-colors";
import type { AtlasLoader } from "@onepage/game-runtime/pixi";
import type { Lobby } from "../protocol";
import { renderSnowballFinale, snowballFinale, snowballFinishLabel } from "./snowball-finale";
import type { Observation, SportId, Stats } from "./contract";
import { isSnowballSport, isSportId, SPORTS } from "../sim/sports-spec";
import { isTeamId, TEAMS } from "../sim/team-identities";
import { courtWatchers, watcherCount, watcherStatus } from "./court-watchers";

interface VictoryPanelOptions {
  lobby: Lobby;
  snapshot: Observation;
  participantId: string | null;
  locked: boolean;
  reconnecting: boolean;
  sittingOut?: boolean;
  reduceMotion?: boolean;
  loadFinaleAtlas?: () => Promise<AtlasLoader>;
}

const assets = `${import.meta.env.BASE_URL}assets/`;
function crest(color: keyof typeof TEAMS) {
  return `<img class="victory-crest" src="${import.meta.env.BASE_URL}${TEAMS[color].icon}" alt="">`;
}

function quantity(count: number, singular: string, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}

function matchStats(sport: SportId, { shots, goals, passes }: Stats) {
  const passCount = quantity(passes, "pass", "passes");
  switch (sport) {
    case "snowball-teams": return quantity(shots, "throw");
    case "crypt-dodge": return `${quantity(shots, "throw")} · ${passCount}`;
    case "rift-volley": return `${quantity(shots, "attack")} · ${quantity(goals, "point")} · ${quantity(passes, "set")}`;
    default: return `${quantity(shots, "shot")} · ${quantity(goals, "goal")} · ${passCount}`;
  }
}

function liveCourt(lobby: Lobby, participantId: string | null, textSlot: (text: string) => string) {
  const winterFriends = lobby.friends && isSnowballSport(lobby.sportId);
  const liveRow = (id: string, name: string, kind: string, status: string, ready: boolean) => `
    <li class="victory-live-row">
      <span class="victory-live-name">${textSlot(name)}${id === participantId ? ' <small>(you)</small>' : ""}</span>
      <span class="victory-live-kind">${kind}</span>
      <span class="victory-live-state" data-ready="${ready}">${status}</span>
    </li>`;
  const players = lobby.seats.map((seat) => {
    const voting = lobby.phase === "results";
    const optedIn = voting ? lobby.returning?.includes(seat.id) : seat.ready;
    return liveRow(seat.id, seat.name, "Player", seat.connected
      ? optedIn ? voting ? "In" : "Ready" : voting ? "Deciding" : "Here"
      : "Reconnecting", seat.connected && !!optedIn);
  });
  const viewers = courtWatchers(lobby, !!winterFriends).map(viewer => {
    const status = winterFriends || viewer.connected ? watcherStatus(viewer) : "Reconnecting";
    return liveRow(viewer.id, viewer.name, "Spectator", status, viewer.connected && viewer.queued);
  });
  const list = [...players, ...viewers].join("");
  return `<section class="victory-card victory-live" aria-labelledby="victory-live-title">
    <h3 id="victory-live-title">Court now</h3>
    ${winterFriends ? `<p class="victory-watch-count">${watcherCount(viewers.length)}</p>` : ""}
    ${list ? `<ul role="list">${list}</ul>` : '<p class="victory-empty">The court is empty.</p>'}
  </section>`;
}

function nextMatch({ lobby, participantId, locked, reconnecting, sittingOut }: VictoryPanelOptions) {
  const seat = lobby.seats.find(({ id }) => id === participantId);
  const viewer = lobby.spectators?.find(({ id }) => id === participantId);
  const winterViewer = viewer && lobby.friends && isSnowballSport(lobby.sportId);
  const position = participantId ? (lobby.queue?.indexOf(participantId) ?? -1) + 1 : 0;
  const returning = (!!participantId && lobby.returning?.includes(participantId))
    || (lobby.phase !== "results" && seat?.ready);
  const seconds = lobby.resultsTicksRemaining === undefined ? null
    : Math.max(0, Math.ceil(lobby.resultsTicksRemaining / 60));
  const open = lobby.phase === "results" && (seconds === null || seconds > 0);
  const label = viewer ? viewer.queued ? winterViewer ? "Leave queue" : "Queued" : "Play next"
    : returning ? "You’re in ✓" : "Play again";
  const present = lobby.seats.filter(({ connected }) => connected);
  const undecided = present.filter(({ id }) => !lobby.returning?.includes(id)).length;
  const votes = `${present.length - undecided} of ${present.length} players in`;
  let status: string;
  if (reconnecting) status = "Reconnecting to the court…";
  else if (winterViewer && locked) status = "Confirming your request…";
  else if (winterViewer && viewer.queued) {
    const place = position > 0 ? `You’re #${position} in line.` : "You’re in the queue.";
    status = sittingOut ? `You’re sitting out this match. ${place}` : place;
  }
  else if (winterViewer) status = "Join the queue to play when a seat opens.";
  else if (lobby.phase === "countdown") status = "The next match is starting.";
  else if (locked && !returning && !viewer?.queued) status = "Confirming your request…";
  else if (viewer?.queued) status = "You’re queued for the next match. Seats open in queue order.";
  else if (returning && lobby.phase === "results") status = undecided
    ? `You’re in · ${votes}. The next match starts once everyone’s in or time runs out.`
    : `You’re in · ${votes}. Waiting for more players before time runs out.`;
  else if (returning) status = lobby.friends
    ? "You’re ready for the next match. Queued spectators get seat priority."
    : "You’re ready. If more players are needed when time runs out, you’ll wait in the lobby.";
  else if (!open) status = "The rematch window has closed.";
  else if (viewer) status = "Join the queue for the next match.";
  else if (lobby.friends) status = `Opt in to play again · ${votes}. Anyone not in when time runs out returns to the friends lobby.`;
  else if (lobby.sportId === "snowball-teams") status = "Opt in to keep your seat. The next match needs equal teams of two to four.";
  else status = "Opt in before time runs out to keep your seat. The match can start early if everyone is ready.";
  const unavailable = winterViewer
    ? lobby.phase === "closing" || locked || reconnecting || !viewer.connected
    : !open || locked || reconnecting || !!returning || !!viewer?.queued || !(seat?.connected || viewer?.connected);
  return `<footer class="victory-next">
    <div class="victory-next-info">
      <div class="victory-next-heading">
        <strong>Next match</strong>
        ${open && seconds !== null ? `<span class="victory-time" aria-label="${seconds} seconds to opt in">${seconds}s to opt in</span>` : ""}
      </div>
      <p class="victory-next-status" role="status">${status}</p>
    </div>
    <div class="victory-actions">
      <button type="button" class="primary" data-result-action="rematch" data-focus-key="victory-rematch" aria-disabled="${unavailable}">${label}</button>
      <button type="button" data-result-action="leave" data-focus-key="victory-leave">Leave court</button>
    </div>
  </footer>`;
}

export function victoryContent(options: VictoryPanelOptions) {
  const labels: string[] = [];
  // Player-authored text is attached after parsing the trusted panel structure.
  const textSlot = (value: string) => `<span data-victory-text="${labels.push(value) - 1}"></span>`;
  const { lobby, snapshot, participantId } = options;
  const finished = lobby.result;
  const sportId = isSportId(finished?.sportId) ? finished.sportId : snapshot.sportId;
  const teamIds = finished?.teamIds?.every(isTeamId) ? finished.teamIds : snapshot.teamIds;
  const roster = finished?.roster ?? [];
  const snowballTeams = sportId === "snowball-teams";
  const teamSize = snapshot.players.length / 2;
  const sportLabel = snowballTeams ? `Snowball Fight · ${teamSize}v${teamSize}` : SPORTS[sportId].label;
  const { snowball, winner, score } = snapshot;
  const winningTeam = typeof winner === "number" ? teamIds[winner] : undefined;
  const present = new Set([...lobby.seats, ...(lobby.spectators ?? [])].map(({ id }) => id));
  const contestant = (playerId: string) => {
    const entry = roster.find((player) => player.playerId === playerId);
    const bot = entry?.kind === "bot";
    const name = bot ? `Bot ${Number(playerId.slice(7)) + 1}` : entry?.name ?? `Contestant ${Number(playerId.slice(7)) + 1}`;
    const id = entry?.participantId;
    return { name, skin: entry?.skin, avatarColor: entry?.avatarColor, detail: id && !present.has(id) ? "Left court" : id && id === participantId ? "You" : "" };
  };
  const snowWinner = snowball?.winnerId ? contestant(snowball.winnerId).name : "";
  const headline = snowball ? snowWinner || "Match complete" : winningTeam ? `${TEAMS[winningTeam].name} win` : "A worthy draw";
  const resultLabel = snowball
    ? snowWinner ? "Winner" : "Result"
    : winner === "draw" ? "Draw" : "Team victory";
  const reason = snowball ? snowballFinishLabel(snowball) : "";
  const finale = snowball ? snowballFinale(snowball, contestant) : null;
  const art = snowball ? "" : winningTeam ? crest(winningTeam) : teamIds.map(crest).join("");
  const background = isSnowballSport(sportId) ? "snowball/select/clearing.webp" : `crypt-menu-v2/${sportId}.webp`;
  const accent = finale ? SNOWBALL_UNIFORMS[finale.champion.color].color : winningTeam ? TEAMS[winningTeam].color : "#f0ce9a";
  const teamScore = !snowball ? `<div class="victory-score" aria-label="Final score">
    <span style="--club-color:${TEAMS[teamIds[0]].color}">${TEAMS[teamIds[0]].name} <b>${score[0]}</b></span>
    <span aria-hidden="true">–</span>
    <span style="--club-color:${TEAMS[teamIds[1]].color}"><b>${score[1]}</b> ${TEAMS[teamIds[1]].name}</span>
    ${snapshot.dodge ? "<small>Rounds</small>" : ""}
  </div>` : "";

  const standings = snowball
    ? `<table class="victory-standings">
        <thead><tr><th scope="col">Place</th><th scope="col">Contestant</th><th scope="col">HP</th><th scope="col">Hits</th></tr></thead>
        <tbody>${snowball.placements.map(({ playerId, place, health, hits }) => {
          const entry = contestant(playerId);
          return `<tr data-winner="${place === 1}"><td>#${place}</td>
            <th scope="row">${textSlot(entry.name)}${entry.detail ? ` <small>(${entry.detail})</small>` : ""}</th>
            <td>${health}</td><td>${hits}</td></tr>`;
        }).join("")}</tbody>
      </table>`
    : `<div class="victory-finished-teams">${([0, 1] as const).map((side) => {
        const color = teamIds[side];
        const entries = roster.filter(({ team }) => team === side).map(({ playerId, stats }) => {
          const entry = contestant(playerId);
          return `<li><span>${textSlot(entry.name)}${entry.detail ? ` <small>(${entry.detail})</small>` : ""}</span>
            ${stats ? `<small>${textSlot(matchStats(sportId, stats))}</small>` : ""}</li>`;
        }).join("");
        return `<section style="--club-color:${TEAMS[color].color}"><h4>${crest(color)}${TEAMS[color].name}</h4>
          <ul role="list">${entries}</ul></section>`;
      }).join("")}</div>`;
  const markup = `<section class="victory-panel" aria-labelledby="victory-title" style="--victory-accent:${accent}">
    <div class="victory-scroll" role="region" aria-label="Match details" tabindex="0" data-focus-key="victory-details">
      <header class="victory-hero" data-art="${snowball ? "snowball" : "teams"}" style="--victory-art:url('${assets}${background}')">
        <div class="victory-headline">
          <p class="victory-eyebrow">${sportLabel} <span aria-hidden="true">·</span> Match complete</p>
          <span class="victory-result-label">${resultLabel}</span>
          <h2 id="victory-title">${textSlot(headline)}</h2>
          ${reason ? `<p class="victory-finish">${reason}</p>` : ""}
          ${teamScore}
        </div>
        <div class="victory-hero-art"${snowball ? "" : ' aria-hidden="true"'}>${art}</div>
      </header>
      <div class="victory-details">
        <section class="victory-card victory-final" aria-labelledby="victory-standings-title">
          <h3 id="victory-standings-title">${snowball ? "Final standings" : "Final lineups"}</h3>
          ${standings}
          ${snowball || snowballTeams ? "" : '<p class="victory-stat-note">Seat totals include plays made by computer cover.</p>'}
        </section>
        ${liveCourt(lobby, participantId, textSlot)}
      </div>
    </div>
    ${nextMatch(options)}
  </section>`;
  return { markup, labels, finale };
}

export function renderVictoryPanel(options: VictoryPanelOptions, includeFinale = true): DocumentFragment {
  const { markup, labels, finale } = victoryContent(options);
  const template = document.createElement("template");
  template.innerHTML = markup;
  for (const slot of template.content.querySelectorAll<HTMLElement>("[data-victory-text]")) {
    slot.replaceWith(document.createTextNode(labels[Number(slot.dataset.victoryText)]!));
  }
  if (includeFinale && finale)
    template.content.querySelector(".victory-hero-art")!.append(renderSnowballFinale(finale, options.reduceMotion, options.loadFinaleAtlas));
  return template.content;
}
