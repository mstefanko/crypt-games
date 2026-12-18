import { observedSnowballMap } from "./snowball-map-view";
import { STANDARD_CAMERA } from "@onepage/game-runtime-three/camera-basis";
import {
  createSnowballCameraResolver, customSnowballCameraPreference, nextSnowballCamera, projectSnowballCourt, snowballPointerGround,
  snowballCameraPreference, snowballPresetValues, snowballScreenDirection, type CustomSnowballCamera, type SnowballCamera,
} from "./snowball-camera";
import { snowballCameraEditor } from "./snowball-camera-editor";
import { TrialCamera, trialCameraLabels } from "./trial-camera";
import { isSnowballSport, sportTeamSize } from "../sim/sports-spec";
import { SNOWBALL_UNIFORMS, snowballSeatColor } from "../sim/snowball-colors";
import { savedCourtToken } from "./online/connection";
import { characterSelect } from "./character-select";
import {
  snowballDiveAvailable, snowballInputState, snowballPointerHeading, SnowballInput, snowballSprintHeld, snowballTraversalAction, snowballTraversalCue,
  type SnowballMoveEdge, type SnowballTraversalCue,
} from "./snowball-input";
import {
  CONCEALMENT_LABEL, TIMBER_PASS_LABEL, snowballConcealmentViewer, snowballPlayerView, snowballViewEvents, timberPassArea,
} from "./snowball-concealment";
import { SnowballGamepad } from "./snowball-gamepad";
import { snowballSprinting, snowballTravelAction, snowballTravelHint } from "./snowball-hud";
import { createMoveHud, moveGuide } from "./move-hud";
import type { MoveContext } from "./move-model";
import { courtMoves } from "./court-moves";
import { snowballMoves, snowBindings, snowMoveCooldown } from "./snowball-moves";
import { createOpeningGuide } from "./opening-guide";
import { COURT_ACTIONS, resolveCourtAction, type CourtAction } from "./court-intent";
import { FrameInterpolation } from "./online/frame-interpolation";
import { installPerformanceDiagnostics } from "./online/performance-diagnostics";
import type { FriendsDirectory, FriendsSession } from "./online/friends";
import { BUILD, PROTOCOL, REMATCH_EXPIRED, isSnowballSkin, quantizeCommand, snowballTeamsStartStatus, type SnowballSkin } from "../protocol";
import type { CourtIntent } from "../friends-protocol";
import { renderCourtWatchers, watcherCount } from "./court-watchers";
import { atlasPageStats, PixiStage } from "@onepage/game-runtime/pixi";
import { BrowserLifecycle } from "@onepage/game-runtime/browser/lifecycle";
import {
  createCryptballSession,
  SPORTS,
  SPORT_IDS,
  TEAMS, TEAM_IDS, DEFAULT_TEAM_IDS, isTeamId, resolveTeamSelection,
  type TeamId, type TeamSelection,
  type SportId,
} from "./session";
import { GUARDIAN_RULES } from "../sim/modes/crypt-guardian/spec";
import { reviveTarget } from "../sim/modes/crypt-guardian/damage";
import { SNOWBALL_CHARGE_TICKS, SNOWBALL_DEAD_ZONE, snowballDodgePhase } from "../sim/modes/snowball/spec";
import { DODGE } from "../sim/modes/crypt-dodge/spec";
import { getFrostwoodMap, getSnowballMap as getLocalSnowballTrialMap, type SnowballMapId } from "../sim/modes/snowball/maps";
import { FROSTWOOD_SEEDS, isHighlandMap } from "../sim/modes/snowball/maps/types";
import { isNewMode, modeStatus, snowballLocalStatus, SnowballPossessionGuide } from "./new-mode-presentation";
import { CourtTouchControls } from "./touch-controls";
import { ownControlSwitched, eligibleTouchTeammates } from "./control-events";
import { isSportId } from "../protocol";
import {
  VIEW,
  screenVectorToWorld,
  unprojectCourt,
  aimHeading,
} from "./projection";
import { CryptballPresenter } from "./presenter";
import { CourtController, courtPreference, courtView, type CourtPreference, type CourtStatus } from "./diorama/controller";
import type { CourtFrame } from "./diorama/types";
import {
  cryptballViewport, fitCryptballScale, followCryptballOrigin, resizeCryptball, resizeMatchViewport,
  type CryptballViewport, type ViewportInsets, type ViewportPoint,
} from "./viewport";
import { CryptballAudio } from "./audio";
import type { CommandFrame, CryptballEvent, Observation } from "./contract";
import type { OnlineSession } from "./online/session";
import type { Lobby } from "../protocol";
import { renderVictoryPanel } from "./victory-panel";
import { renderSnowballFinale, snowballFinale, snowballFinishLabel } from "./snowball-finale";

const FROSTWOOD_LABEL = "Frostwood";
const snowballTrialOptions = [
  ["yard", "Yard"],
  ["open-yard", "Expanded Yard"],
  ["lantern-lodge", "Lantern Lodge"],
  ["timber-pass", TIMBER_PASS_LABEL],
  ["frostwood", FROSTWOOD_LABEL],
] as const satisfies readonly (readonly [SnowballMapId, string])[];
type SnowballTrialChoice = typeof snowballTrialOptions[number][0];

function highlandMapLabel(map: Observation["snowballMap"]) {
  if (map?.id === "frostwood") return `${FROSTWOOD_LABEL} · Seed ${map.revision}`;
  if (map?.id === "timber-pass") return TIMBER_PASS_LABEL;
}

export async function mountCryptball() {
  const game = document.querySelector<HTMLElement>("#game")!,
    root = document.querySelector<HTMLElement>("#stage")!,
    overlay = document.querySelector<HTMLElement>("#overlay")!,
    notice = document.querySelector<HTMLElement>("#notice")!,
    prompt = document.querySelector<HTMLElement>("#prompt")!,
    scoreboard = document.querySelector<HTMLElement>("#hud")!;
  const status = document.querySelector<HTMLElement>("#match-status")!;
  const openingGuide = createOpeningGuide(game, status);
  const snowballGuide = new SnowballPossessionGuide();
  const setupAnnouncement = document.createElement("div");
  setupAnnouncement.className = "visually-hidden";
  setupAnnouncement.setAttribute("role", "status");
  game.append(setupAnnouncement);
  const announceSetup = (message: string) => { setupAnnouncement.textContent = message; };
  const launchParams = new URL(location.href).searchParams;
  const requestedSport = launchParams.get("sport");
  const snowballTrial = launchParams.get("snowballTrial") === "1";
  const concealmentTrial = snowballTrial && launchParams.get("snowballConcealment") === "1";
  const seedParam = launchParams.get("snowballSeed");
  const requestedFrostwoodSeed = snowballTrial && seedParam && /^[1-9]\d*$/.test(seedParam)
    ? FROSTWOOD_SEEDS.find(seed => seed === Number(seedParam)) : undefined;
  let snowballTrialChoice: SnowballTrialChoice = requestedFrostwoodSeed === undefined ? "yard" : "frostwood";
  let frostwoodSeed = requestedFrostwoodSeed;
  const selectedFrostwoodSeed = () =>
    frostwoodSeed ??= FROSTWOOD_SEEDS[Math.floor(Math.random() * FROSTWOOD_SEEDS.length)]!;
  const rendererOverride = courtPreference(launchParams.get("renderer"));
  let sportId: SportId = isSportId(requestedSport)
    ? requestedSport
    : "cryptball";
  const performanceDiagnostics = installPerformanceDiagnostics({ clientBuild: BUILD,
    clientRevision: import.meta.env.VITE_CRYPTBALL_REVISION ?? "unknown", mode: sportId });
  const menuSportIds = SPORT_IDS.filter(id => id !== "snowball-teams");
  let snowballSide: 0 | 1 = 0;
  let preferredOnlineSide: 0 | 1 | undefined;
  const sport = () => SPORTS[sportId];
  const onlineSportLabel = (id: SportId) => id === "snowball-teams" ? "Snowball Fight · Teams" : SPORTS[id].label;
  const pauseDescription = () => sportId === "snowball-teams"
    ? "The match continues. Your remaining lives are still at risk."
    : "The online match continues while you are away.";
  const reconnectingDescription = () => online?.spectator
    ? "Reconnecting your view…"
    : sportId === "snowball-teams"
      ? "Reconnecting… The match continues and any hits still count."
      : "Reconnecting — computer covering your player…";
  let guardianPractice: { weapon?: "cannon" | "hook" | "maul"; immortal?: boolean } = {};
  let guardianSeed = (Date.now() ^ 0xc7ba11) >>> 0;
  let touchMode = matchMedia("(pointer: coarse)").matches;
  const touchGuidance: Record<Exclude<SportId, "snowball" | "snowball-teams">, string> = {
    cryptball: "Tap to pass a playable ball or slide otherwise. Hold / release to shoot; flick to slide.",
    cryptkick: "Tap to pass in possession or tackle otherwise. Hold / release to shoot; flick to slide.",
    cryptcheck: "Tap to pass with the puck or poke without it. Hold / release to shoot; flick to body-check.",
    "rift-volley": "Tap to serve, set a reachable ball, or dig a low falling ball. Hold / release to attack; flick to dig.",
    "crypt-dodge": "Empty-handed: touch to catch immediately. Carrying: tap to pass, hold / release to throw. Flick to dive.",
    "crypt-guardian": "Collect an orb; tap to pass, hold / release to throw. Empty-handed: tap to evade, hold to catch. Hold near a downed ally to revive; flick to escape.",
  };
  const secondaryGuidance: typeof touchGuidance = {
    cryptball: "pass a reachable orb or slide",
    cryptkick: "pass in possession or tackle",
    cryptcheck: "push-pass with the puck or poke",
    "rift-volley": "serve, set, or dig a low falling ball",
    "crypt-dodge": "pass while carrying or catch",
    "crypt-guardian": "pass while carrying, hold near a downed ally to revive, or dive",
  };
  function controlDevice() {
    return touchMode ? "touch" : usingSnowballPad && isSnowballSport(sportId) ? "gamepad" : "keyboard";
  }
  function controlsText() {
    if (sportId === "snowball" || sportId === "snowball-teams") return "";
    const moveHalf = prefs.leftHanded ? "right" : "left";
    const actionHalf = prefs.leftHanded ? "left" : "right";
    if (touchMode) {
      const actions = `${touchGuidance[sportId]} ${trialActive() ? "Use the turn buttons to aim." : "Drag the action finger to aim."}`;
      const sides = `Drag on the ${moveHalf} half to move. Use the ${actionHalf} half for actions, even with one finger.`;
      const switching = trialActive() ? "Use Switch to change athletes." : "Tap an ally ring to pass when playable or switch off-ball.";
      return `${sides} ${actions} To dash, lift the movement thumb, touch near its starting ring again, and drag quickly. ${switching} Tap the score to pause. Lift both fingers together to cancel a charge.`;
    }
    return `WASD / arrows move · J / left mouse ${sport().controls.strike.toLowerCase()} · K / middle mouse ${sport().controls.pass.toLowerCase()} · Right-click to ${secondaryGuidance[sportId]} · Shift / I ${sport().controls.slide.toLowerCase()}${sportId === "cryptcheck" ? " · E body-check" : ""} · Space / L ${sport().controls.dash.toLowerCase()} · Q switches`;
  }
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-label", "Cryptball court");
  canvas.tabIndex = -1;
  root.append(canvas);
  const stage = new PixiStage(canvas, { transparent: true }),
    presenter = new CryptballPresenter(stage),
    audio = new CryptballAudio((text) => (notice.textContent = text));
  const rendererNotice = document.createElement("div");
  rendererNotice.id = "court-renderer-notice";
  rendererNotice.hidden = true;
  const rendererMessage = document.createElement("span");
  rendererMessage.setAttribute("role", "status");
  const rendererRetry = document.createElement("button");
  rendererRetry.type = "button";
  rendererRetry.textContent = "Retry 3D";
  rendererNotice.append(rendererMessage, rendererRetry);
  game.append(rendererNotice);
  let rendererStatus: CourtStatus = "classic";
  let classicBackground: number;
  let settingsRendererStatus: (() => void) | undefined;
  let lastCourtFrame: CourtFrame | undefined;
  let redrawPresentation: (() => void) | undefined;
  let drawingCourt = false;
  const resolveCamera = createSnowballCameraResolver();
  let cameraBasis = STANDARD_CAMERA;
  let cameraZoom = 1;
  let cameraCutPending: SnowballCamera | undefined;
  let cameraEdit: {
    panel: ReturnType<typeof snowballCameraEditor>;
    opening: CustomSnowballCamera;
    draft: CustomSnowballCamera;
    reset: boolean;
  } | undefined;
  const cameraAnnouncement = document.createElement("span");
  cameraAnnouncement.className = "visually-hidden";
  cameraAnnouncement.setAttribute("role", "status");
  game.append(cameraAnnouncement);
  let cameraAnnouncementTimer: ReturnType<typeof setTimeout> | undefined;
  const trialCamera = new TrialCamera();
  let trialWarmFrames = 0;
  const trialTurnKeys = new Set<string>();
  let trialLocked = false;

  function releaseTrialMouse() {
    trialLocked = false;
    if (document.pointerLockElement === canvas) document.exitPointerLock();
  }

  function captureTrialMouse() {
    if (!trialLookOpen() || controlDevice() !== "keyboard" || document.pointerLockElement) return;
    // Embedded browsers can reject capture. Relative movement and Z/X still work.
    try { void canvas.requestPointerLock?.()?.catch(() => {}); } catch { /* unsupported */ }
  }

  const trialHud = document.createElement("div");
  trialHud.id = "trial-camera-hud";
  trialHud.hidden = true;
  const trialInfo = document.createElement("div");
  trialInfo.className = "trial-camera-info";
  const trialLabel = document.createElement("strong");
  const trialHint = document.createElement("span");
  const trialBearing = document.createElement("i");
  trialBearing.className = "trial-bearing";
  trialBearing.setAttribute("aria-hidden", "true");
  const trialHand = document.createElement("div");
  trialHand.className = "trial-hand";
  const trialHandLabel = document.createElement("span");
  const trialCharge = document.createElement("progress");
  trialCharge.setAttribute("aria-label", "Throw or shot charge");
  trialHand.append(trialHandLabel, trialCharge);
  const trialTouchControls = document.createElement("div");
  trialTouchControls.className = "trial-touch-controls";
  trialInfo.append(trialLabel, trialHint);
  trialHud.append(trialBearing, trialHand, trialInfo, trialTouchControls);
  game.append(trialHud);
  game.dataset.trialCamera = "court";
  const trialTurnPointers = new Map<number, number>();
  let trialReleaseHeading: number | undefined;
  let trialTouchHeading: number | undefined;
  let trialTouchAction: number | undefined;

  function trialActor(state: Observation) {
    if (online || rendererStatus !== "three" || !court.ready ||
        !["play", "pause", "help", "settings"].includes(screen) || state.phase === "results") return;
    const id = state.controlledId;
    if (state.snowball && !state.snowball.athletes[id]?.health ||
        state.dodge && !state.dodge.athletes[id]?.lives ||
        state.guardian && state.guardian.athletes[id]?.status !== "active") return;
    return state.players.find(p => p.id === id);
  }

  function trialActive(state = observation) {
    return trialCamera.mode !== "court" && !!trialActor(state);
  }

  function trialLookOpen() {
    return trialActive() && hasLocalInput() && !friendsPanel.querySelector("details[open]");
  }

  function trialHeading() {
    return trialActive() ? trialCamera.heading() : undefined;
  }

  function syncTrialSurface(state = displayedObservation, frame?: CourtFrame) {
    const active = trialActive(state);
    game.dataset.trialCamera = active ? trialCamera.mode : "court";
    trialHud.hidden = !active || !hasLocalInput();
    if (trialHud.hidden) {
      if (trialLocked) releaseTrialMouse();
      trialTurnPointers.clear();
      return;
    }
    const device = controlDevice();
    trialTouchControls.hidden = device !== "touch";
    if (device === "touch") trialSwitch.hidden = eligibleTouchTeammates(state).length === 0;
    const player = state.players.find(p => p.id === state.controlledId);
    const charging = player?.charging || state.snowball?.athletes[state.controlledId]?.phase === "charge";
    const winter = isSnowballSport(state.sportId) ? snowballInputState(state) : undefined;
    const held = winter ? winter.held : frame?.balls.some(ball => ball.holderId === state.controlledId);
    const snowLabel = winter?.live ? snowballLocalStatus(state, snowInput.recovering(state)) ||
      (winter.committed ? "Windup" : !held ? "Empty" : "") : "";
    writeText(trialLabel, `${trialCameraLabels[trialCamera.mode]} prototype`);
    writeText(trialHint, device === "touch" ? "" : device === "gamepad"
      ? "Right stick turns · H centers · G changes view"
      : "Mouse or Z/X turns · H centers · G changes view");
    trialHand.hidden = !charging && !held && !snowLabel;
    trialCharge.hidden = !charging;
    if (charging) {
      trialCharge.max = isSnowballSport(state.sportId) ? SNOWBALL_CHARGE_TICKS : state.dodge ? DODGE.chargeTicks : 24;
      trialCharge.value = player?.chargeTicks ?? 0;
    }
    writeText(trialHandLabel, snowLabel || (charging ? "Charging" : state.sportId === "cryptcheck" ? "Puck controlled" : "Ball ready"));
  }

  function resetTrialInput() {
    const player = observation.players.find(p => p.id === observation.controlledId);
    const winter = isSnowballSport(sportId) ? snowballInputState(observation) : undefined;
    resetInputs();
    touch.consume(performance.now());
    if (screen === "play" && (player?.charging || winter?.packing || winter?.charging)) edges.cancel = true;
    court.suspendMeasurement();
    hudGeometry = undefined;
  }

  function cycleTrialCamera() {
    const player = trialActor(observation);
    if (!player || cameraEdit || !orientationGate.hidden ||
        !(screen === "pause" || hasLocalInput())) return;
    const heldTurns = [...trialTurnKeys];
    trialCamera.cycle(player.x, player.y);
    trialWarmFrames = 2;
    cameraCutPending = undefined;
    resetTrialInput();
    for (const key of heldTurns) trialTurnKeys.add(key);
    if (trialCamera.mode === "court") releaseTrialMouse();
    else captureTrialMouse();
    updateCameraControl();
    cameraAnnouncement.textContent = `View: ${trialCameraLabels[trialCamera.mode]}`;
    clearTimeout(cameraAnnouncementTimer);
    cameraAnnouncementTimer = setTimeout(() => { cameraAnnouncement.textContent = ""; }, 1500);
  }

  function availableCamera() {
    return rendererStatus === "three" && isSnowballSport(sportId);
  }

  function updateCameraControl() {
    const trial = overlay.querySelector<HTMLButtonElement>("#trial-camera");
    if (trial) {
      trial.hidden = !trialActor(observation);
      writeText(trial, `View: ${trialCameraLabels[trialCamera.mode]}`);
    }
    const control = overlay.querySelector<HTMLButtonElement>("#snowball-camera");
    if (!control) return;
    const adjust = overlay.querySelector<HTMLButtonElement>("#adjust-snowball-camera")!;
    const hidden = !availableCamera() || trialActive();
    if (hidden && (document.activeElement === control || document.activeElement === adjust))
      (trial && !trial.hidden ? trial : overlay.querySelector<HTMLButtonElement>(".menu-actions button"))?.focus();
    control.hidden = adjust.hidden = hidden;
    writeText(control, `Camera: ${prefs.snowballCamera}`);
  }

  function cycleCamera() {
    if (!availableCamera() || cameraEdit || trialActive()) return;
    cameraCutPending = nextSnowballCamera(cameraCutPending ?? prefs.snowballCamera, prefs.snowballCustomCamera);
  }

  function applyCameraCut() {
    if (!cameraCutPending) return;
    if (!availableCamera() || cameraEdit || !["play", "pause"].includes(screen)) {
      cameraCutPending = undefined;
      return;
    }
    if (screen === "play" && (snowInput.primaryInProgress || touch.visual.action)) return;
    prefs.snowballCamera = cameraCutPending;
    cameraCutPending = undefined;
    save();
    updateCameraControl();
    cameraAnnouncement.textContent = `Camera: ${prefs.snowballCamera}`;
    clearTimeout(cameraAnnouncementTimer);
    cameraAnnouncementTimer = setTimeout(() => { cameraAnnouncement.textContent = ""; }, 1500);
  }

  function syncCamera() {
    const selected = prefs.snowballCamera;
    const values = !availableCamera() || trialActive(displayedObservation) ? snowballPresetValues.Standard : cameraEdit?.draft ??
      (selected === "Custom" ? prefs.snowballCustomCamera! : snowballPresetValues[selected]);
    const { basis, zoom } = resolveCamera(values);
    if (cameraBasis === basis && cameraZoom === zoom) return false;
    cameraBasis = basis;
    cameraZoom = zoom;
    cameraOrigin = undefined;
    hudGeometry = undefined;
    presenter.setCameraBasis(basis);
    return true;
  }

  function screenCourt(x: number, y: number, state: Observation) {
    return projectSnowballCourt(cameraBasis, x, y, state.sportId, 0, observedSnowballMap(state));
  }

  const court = new CourtController(canvas, status => {
    const lostTrial = status !== "three" && trialCamera.mode !== "court";
    rendererStatus = status;
    presenter.setDiorama(status === "three");
    const background = stage.app.renderer.background;
    background.color = status === "three" ? 0 : classicBackground;
    background.alpha = status === "three" ? 0 : 1;
    if (status !== "three") lastCourtFrame = undefined;
    const message = rendererFallbackMessage();
    rendererNotice.hidden = !message;
    rendererMessage.textContent = message;
    hudGeometry = undefined;
    if (status !== "three") {
      trialCamera.reset();
      if (lostTrial) {
        if (!disposed) resetTrialInput();
        syncTrialSurface();
      }
      cameraCutPending = undefined;
      dismissCameraEdit();
    }
    if ((syncCamera() || lostTrial) && !drawingCourt && !disposed && viewport && matchSurface()) {
      prepareCamera(displayedObservation);
      redrawPresentation?.();
      stage.render(0);
      positionOpeningGuide(displayedObservation);
      drawTouchCues();
    }
    updateCameraControl();
    settingsRendererStatus?.();
  });
  function rendererFallbackMessage() {
    if (rendererStatus === "unavailable") return "3D unavailable. Using Classic 2D.";
    if (rendererStatus === "slow") return "3D was running slowly. Using Classic 2D.";
    return "";
  }
  function syncCourt() {
    const countdown = screen === "online-lobby" && online?.lobby?.phase === "countdown";
    const active = matchSurface() || countdown;
    if (online || !["play", "pause", "help", "settings"].includes(screen)) {
      const wasTrial = trialCamera.mode !== "court";
      trialCamera.reset();
      if (wasTrial) syncTrialSurface();
    }
    court.select(active ? sportId : null, rendererOverride === "auto" ? prefs.renderer : rendererOverride,
      active ? observedSnowballMap(observation) : undefined);
  }
  function renderCourt(frame: CourtFrame | undefined, sampleTime?: number) {
    stage.render(0, () => {
      if (!frame) return;
      let basis = cameraBasis;
      let zoom = cameraZoom;
      let trialDraw = trialActive(frame.state);
      const draw = (current: CourtFrame, time?: number) => {
        drawingCourt = true;
        try {
          const view = courtView(stage.camera, stage.width, stage.height);
          view.basis = basis;
          if (trialActive(current.state)) view.trial = trialCamera.view;
          court.draw(current, view, time);
        } finally {
          drawingCourt = false;
        }
      };
      draw(frame, sampleTime);
      // Surface activation and retirement can change the effective basis inside
      // draw. Reproject before Pixi presents the frame with the new surface.
      while (basis !== cameraBasis || zoom !== cameraZoom || trialDraw && !trialActive(frame.state)) {
        basis = cameraBasis;
        zoom = cameraZoom;
        trialDraw = false;
        prepareCamera(displayedObservation);
        stage.camera.apply(stage.world);
        redrawPresentation?.();
        if (lastCourtFrame) draw(lastCourtFrame);
      }
    });
  }
  const modeHud = document.createElement("div"); modeHud.id = "mode-hud"; modeHud.hidden = true;
  const modeSummary = document.createElement("div"); modeSummary.setAttribute("role", "status");
  const moves = createMoveHud(game);
  let moving = false;
  const bossMeter = document.createElement("progress"); bossMeter.max = 300; bossMeter.setAttribute("aria-label", "Guardian health");
  const roster = document.createElement("div"); roster.className = "mode-roster";
  const rosterCards: HTMLSpanElement[] = [];
  let middleHeld = false;
  modeHud.append(modeSummary, bossMeter, roster); game.append(modeHud);
  let online: OnlineSession | null = null;
  let friendsSession: FriendsSession | null = null;
  let directory: FriendsDirectory | null = null;
  let watcherRetry = 0;
  let courtRequest = 0;
  let pendingCourt: { courtId: string; intent: CourtIntent; generation: number } | null = null;
  let transferringCourt: OnlineSession | null = null;
  let courtAdmission: Promise<void> = Promise.resolve();
  let restoringGroupCourt = false;
  const rememberedCourtKey = (key: string) => `cryptball-friends-court:${BUILD}:${PROTOCOL}:${key}`;
  const friendsPanel = document.createElement("aside");
  friendsPanel.id = "friends-panel"; friendsPanel.hidden = true;
  friendsPanel.setAttribute("aria-label", "Friends and courts"); game.append(friendsPanel);

  let onlineJoinGeneration = 0;
  let onlineLobbyKey = "";
  let session: ReturnType<typeof createCryptballSession> | OnlineSession = createCryptballSession({ mode: "match", sportId }),
    screen = "loading",
    returnScreen = "title",
    disposed = false,
    debug = false,
    startingReady = false,
    finishingElapsed = 0,
    previousFrameTime = 0,
    frameRate = 60;
  let observation = session.observe();
  let displayedObservation = observation;
  let cameraOrigin: ViewportPoint | undefined;
  let cameraPlayer = "";
  let cameraEpoch = -1;
  let cameraSession: OnlineSession | null = null;
  let viewport: CryptballViewport | undefined;
  let followEligible = false;
  let readableFollow = false;
  let hudGeometry: ReturnType<typeof measureHud> | undefined;
  let viewportInsets: ViewportInsets = { top: 0, right: 0, bottom: 0, left: 0 };
  const abort = new AbortController(),
    signal = abort.signal;
  const keys = new Set<string>();
  const pad = new SnowballGamepad();
  const snowInput = new SnowballInput();
  let usingSnowballPad = false;
  let snowControlAvailable = false;
  let snowMovement: Pick<CommandFrame, "moveX" | "moveY"> = {};
  let snowSprintHeld = false;
  let crossingCue: SnowballTraversalCue | null = null;
  let lastPadMove: { x: number; y: number } | undefined;
  let lastPadDuck = false;
  const snowButtons = document.createElement("div");
  snowButtons.id = "snow-controls";
  snowButtons.hidden = true;
  const duckButton = document.createElement("button");
  duckButton.id = "snow-duck";
  duckButton.textContent = "Duck";
  duckButton.setAttribute("aria-pressed", "false");
  const diveButton = document.createElement("button");
  diveButton.id = "snow-dive";
  diveButton.textContent = "Dive";
  diveButton.setAttribute("aria-label", "Dive");
  const skidButton = document.createElement("button");
  skidButton.id = "snow-slide";
  skidButton.textContent = "Slide";
  const jumpButton = document.createElement("button");
  jumpButton.id = "snow-jump";
  jumpButton.textContent = "Jump";
  const snowCooldown = document.createElement("span");
  snowCooldown.id = "snow-cooldown";
  snowCooldown.hidden = true;
  function keyboardDirection() {
    const dx =
        Number(keys.has("KeyD") || keys.has("ArrowRight")) -
        Number(keys.has("KeyA") || keys.has("ArrowLeft")),
      dy =
        Number(keys.has("KeyS") || keys.has("ArrowDown")) -
        Number(keys.has("KeyW") || keys.has("ArrowUp"));
    return { dx, dy };
  }
  function pressSnowMove(edge: SnowballMoveEdge) {
    edges[edge] = true;
    if (!isSnowballSport(sportId)) return;
    // Lock travel to the direction at the press, even if movement lifts before the next sample.
    const { dx, dy } = keyboardDirection();
    if (!dx && !dy && !touch.visual.movement) return;
    const stick = touch.movementVector;
    const state = online?.rawObserve() ?? observation;
    const player = state.players.find(p => p.id === state.controlledId);
    const x = dx || dy ? dx : stick.x, y = dx || dy ? dy : stick.y;
    const direction = trialActive(state) ? trialCamera.direction(x, y)
      : snowballScreenDirection(cameraBasis, x, y, sportId, player, observedSnowballMap(state));
    const magnitude = dx || dy ? 1 : Math.min(1, Math.hypot(stick.x, stick.y));
    edges.moveX = direction.x * magnitude;
    edges.moveY = direction.y * magnitude;
  }
  const moveButtons = [[diveButton, "slide"], [skidButton, "skid"], [jumpButton, "jump"]] as const;
  for (const [button, edge] of moveButtons) {
    button.addEventListener("pointerdown", event => {
      if (screen !== "play" || button.disabled) return;
      event.preventDefault();
      pressSnowMove(edge);
    }, { signal });
    button.addEventListener("click", event => {
      if (event.detail === 0 && screen === "play" && !button.disabled) pressSnowMove(edge);
    }, { signal });
  }
  const fakeButton = document.createElement("button");
  fakeButton.id = "snow-fake";
  fakeButton.textContent = "Fake";
  fakeButton.hidden = true;
  fakeButton.addEventListener("pointerdown", event => {
    if (fakeButton.hidden || screen !== "play") return;
    event.preventDefault();
    requestSnowballFake();
  }, { signal });
  fakeButton.addEventListener("click", event => {
    if (event.detail === 0 && !fakeButton.hidden && screen === "play") requestSnowballFake();
  }, { signal });
  const localSnowStatus = document.createElement("span");
  localSnowStatus.className = "snow-local-status";
  localSnowStatus.hidden = true;
  localSnowStatus.setAttribute("aria-hidden", "true");
  snowButtons.append(snowCooldown, fakeButton, diveButton, skidButton, duckButton, jumpButton);
  game.append(snowButtons, localSnowStatus);
  let duckPointer: number | undefined;
  function releaseDuck() {
    const id = duckPointer;
    duckPointer = undefined;
    duckButton.setAttribute("aria-pressed", "false");
    if (id !== undefined && duckButton.hasPointerCapture(id)) duckButton.releasePointerCapture(id);
  }
  duckButton.addEventListener("pointerdown", event => {
    if (duckPointer !== undefined || screen !== "play") return;
    event.preventDefault();
    duckPointer = event.pointerId;
    duckButton.setPointerCapture(event.pointerId);
    duckButton.setAttribute("aria-pressed", "true");
  }, { signal });
  for (const event of ["pointerup", "pointercancel", "lostpointercapture"] as const)
    duckButton.addEventListener(event, e => { if (e.pointerId === duckPointer) releaseDuck(); }, {signal});
  const touch = new CourtTouchControls(
    intent => resolveCourtAction(online ? online.rawObserve() : session.observe(), intent).press,
    held => snowInput.setPrimary("touch", held, undefined, held ? undefined : trialHeading()),
  );
  const touchCues = document.createElement("div");
  touchCues.id = "touch-cues"; touchCues.setAttribute("aria-hidden", "true");
  const moveCue = document.createElement("div"), actionCue = document.createElement("div"), teammateCues = document.createElement("div");
  moveCue.className = "touch-stick"; actionCue.className = "touch-aim";
  moveCue.append(document.createElement("i")); actionCue.append(document.createElement("i"));
  touchCues.append(moveCue, actionCue, teammateCues); game.append(touchCues);
  let touchFacing: number | undefined;
  const capturedTouches = new Set<number>();
  const inputMode = (isTouch: boolean) => {
    usingSnowballPad = false;
    if (touchMode !== isTouch) hudGeometry = undefined;
    touchMode = isTouch;
    game.dataset.input = isTouch ? "touch" : "pointer";
  };
  inputMode(touchMode);
  let pendingEvents: CryptballEvent[] = [];
  let snowballMouse = false;
  let edges: CommandFrame = {},
    pointerHeld = false,
    secondaryHeld = false,
    secondaryAction: CourtAction | undefined,
    pointerAim: { x: number; y: number } | undefined;
  let prefs = {
    leftHanded: false,
    snowballOverview: false,
    snowballTeamFollow: false,
    music: 0.7,
    effects: 0.8,
    skin: "knight" as SnowballSkin,
    teamId: DEFAULT_TEAM_IDS[0] as TeamId,
    opponentId: DEFAULT_TEAM_IDS[1] as TeamId,
    reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
    renderer: "auto" as CourtPreference,
    snowballCamera: snowballCameraPreference(undefined),
    snowballCustomCamera: undefined as CustomSnowballCamera | undefined,
  };
  try {
    const p = JSON.parse(
      localStorage.getItem("cryptball-preferences") ?? "null",
    );
    if (p) {
      if (typeof p.snowballTeamFollow === "boolean") prefs.snowballTeamFollow = p.snowballTeamFollow;
      if (typeof p.snowballOverview === "boolean") prefs.snowballOverview = p.snowballOverview;
      if (typeof p.leftHanded === "boolean") prefs.leftHanded = p.leftHanded;
      if (isSnowballSkin(p.skin)) prefs.skin = p.skin;
      if (isTeamId(p.teamId)) prefs.teamId = p.teamId;
      if (isTeamId(p.opponentId)) prefs.opponentId = p.opponentId;
      prefs.renderer = courtPreference(p.renderer);
      prefs.snowballCustomCamera = customSnowballCameraPreference(p.snowballCustomCamera);
      prefs.snowballCamera = snowballCameraPreference(p.snowballCamera, prefs.snowballCustomCamera);
      prefs.opponentId = resolveTeamSelection(prefs.teamId, prefs.opponentId)[1];
      for (const key of ["music", "effects"] as const)
        if (typeof p[key] === "number" && p[key] >= 0 && p[key] <= 1)
          prefs[key] = p[key];
      if (typeof p.reducedMotion === "boolean")
        prefs.reducedMotion = p.reducedMotion;
    }
  } catch {}
  rendererRetry.addEventListener("click", () => {
    court.retry();
    if (screen === "play") canvas.focus();
  }, { signal });
  let muted = false;
  const save = () => {
    try {
      localStorage.setItem("cryptball-preferences", JSON.stringify(prefs));
    } catch {}
  };
  const resetInputs = () => {
    trialTurnPointers.clear();
    trialReleaseHeading = trialTouchHeading = trialTouchAction = undefined;
    snowInput.reset(); snowControlAvailable = false;
    moving = false;
    snowMovement = {};
    snowSprintHeld = false;
    crossingCue = null;
    fakeButton.hidden = true;
    touch.cancel();
    if (isSnowballSport(sportId)) touch.consume(performance.now());
    lastPadMove = undefined; lastPadDuck = false;
    touchFacing = undefined; middleHeld = false;
    for (const id of capturedTouches) releaseTouch(id);
    keys.clear();
    trialTurnKeys.clear();
    releaseDuck(); pad.suspend();
    secondaryHeld = false; secondaryAction = undefined;
    pointerHeld = false;
    pointerAim = undefined;
    edges = {};
  };
  const cancel = () => {
    if (screen === "frame-error") return;
    resetInputs();
    if (online) online.releaseInput();
    else if (!isSnowballSport(sportId) || !snowballInputState(session.observe()).committed)
      session.step({ cancel: true });
    observation = session.observe();
    drawTouchCues();
  };
  let localMusicMatch = 0;
  function observeMusic() {
    if (online) {
      const snapshot = online.musicObservation(audio.lastMusicStamp);
      if (snapshot) {
        audio.observeMusic(snapshot.state, snapshot.stamp, snapshot.controlledTeam);
        if (screen === "play" && online.hasLocalControl && isSnowballSport(snapshot.state.sportId))
          audio.confirmedFlights(snapshot.state, snapshot.stamp.generation);
      }
    } else {
      audio.observeMusic(observation, { matchId: `local:${localMusicMatch}`, epoch: localMusicMatch, generation: 0, snapshotSeq: observation.tick }, observation.players.find(player => player.id === observation.controlledId)?.team ?? null);
    }
  }
  const frameInterpolation = new FrameInterpolation();
  let diagnosticMetadataAt = 0;
  let frameSteps = 0;
  if (performanceDiagnostics.enabled) {
    for (const type of ["keydown", "keyup", "pointerdown", "pointerup", "pointermove", "pointercancel"]) {
      window.addEventListener(type, event => {
        if (screen === "play") performanceDiagnostics.captureInput("physical-event", event.timeStamp);
      }, { signal, capture: true, passive: true });
    }
  }
  let localViewSource: Observation | undefined;
  let localView: Observation;
  function presentationView(state: Observation) {
    if (!state.snowballConcealment || online) return state;
    if (state !== localViewSource) {
      localViewSource = state;
      localView = snowballPlayerView(state);
    }
    return localView;
  }
  const capturePresentation = () => {
    if (!online) { frameInterpolation.capture(presentationView(observation)); return; }
    const correction = online.takePresentationCorrection();
    if (correction) {
      frameInterpolation.correct(correction.before, correction.after,
        performance.now(), correction.key, correction.reset);
      // The detached correction already contains the confirmed current render view.
      observation = correction.after;
    }
    const previousPrediction = online.takePreviousPrediction();
    if (previousPrediction) frameInterpolation.capture(previousPrediction);
    frameInterpolation.capture(observation);
  };
  const orientationGate = document.querySelector<HTMLElement>("#orientation-gate")!;
  const touchPhone = matchMedia("(pointer: coarse)").matches && Math.min(window.screen.width, window.screen.height) <= 600;
  const phonePortrait = matchMedia("(max-width: 600px) and (orientation: portrait)");
  const portrait = matchMedia("(orientation: portrait)");
  let portraitAccepted = false;
  let fullscreenDeclined = false;
  let gameFullscreen = false;
  let gameExitingFullscreen = false;
  function releaseLandscape() {
    if (!gameFullscreen) return;
    try { window.screen.orientation?.unlock?.(); } catch {}
    if (document.fullscreenElement) {
      gameExitingFullscreen = true;
      void document.exitFullscreen().catch(() => {}).finally(() => { gameExitingFullscreen = false; gameFullscreen = false; });
    } else gameFullscreen = false;
  }
  function requestLandscape() {
    if (!touchPhone || fullscreenDeclined || navigator.userActivation?.isActive === false) return;
    const orientation = window.screen.orientation as ScreenOrientation & { lock?: (value: string) => Promise<void> };
    // Fullscreen and orientation lock are optional enhancements; Safari falls back to the notice.
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      void document.documentElement.requestFullscreen().then(() => {
        gameFullscreen = true;
        if (!disposed && !fullscreenDeclined && document.fullscreenElement && ["starting", "play", "pause", "online-lobby", "online-starting"].includes(screen)) return orientation.lock?.("landscape");
        releaseLandscape();
      }).catch(() => {});
    }
  }
  function syncOrientation() {
    if (!phonePortrait.matches) portraitAccepted = false;
    const blocked = touchPhone && phonePortrait.matches && !portraitAccepted && ["play", "pause", "starting", "online-starting"].includes(screen);
    const wasHidden = orientationGate.hidden;
    if (blocked) dismissCameraEdit();
    orientationGate.hidden = !blocked;
    game.inert = blocked;
    orientationGate.querySelector("p")!.textContent = online?.spectator
      ? "Turn your phone sideways. The match continues while your view is paused."
      : online
      ? sportId === "snowball-teams"
        ? `Turn your phone sideways. ${pauseDescription()} Resume when ready.`
        : "Turn your phone sideways. The match continues while the computer covers your player. Resume when ready."
      : "Turn your phone sideways, then resume when ready.";
    if (blocked && screen === "play") pause();
    if (blocked && wasHidden) document.querySelector<HTMLButtonElement>("#portrait-continue")!.focus();
    if (!blocked && !wasHidden) overlay.querySelector<HTMLButtonElement>(".menu-actions button")?.focus();
  }
  document.querySelector("#portrait-continue")!.addEventListener("click", () => {
    portraitAccepted = true;
    fullscreenDeclined = true;
    releaseLandscape();
    syncOrientation();
    resize();
    // Rotation never resumes a paused match; the existing Resume action remains explicit.
    overlay.querySelector<HTMLButtonElement>("button")?.focus();
  }, { signal });
  document.addEventListener("fullscreenchange", () => {
    if (!document.fullscreenElement) {
      if (gameFullscreen && !gameExitingFullscreen) fullscreenDeclined = true;
      gameFullscreen = false;
    }
    resize();
  }, { signal });
  phonePortrait.addEventListener("change", () => { cancel(); syncOrientation(); resize(); }, { signal });
  portrait.addEventListener("change", () => { dismissCameraEdit(); }, { signal });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      presenter.suspendWeather();
      court.suspendMeasurement();
    }
  }, { signal });
  const lifecycle = new BrowserLifecycle({
    tick,
    interruptionPolicy: "suspend-input",
    releaseInputWhileVisible: () => !!online,
    onInputSuspension(suspended) {
      if (suspended) {
        if (online) {
          online.suspend();
          if (screen === "play") showOnlinePause();
        } else if (screen === "play") pause();
      } else if (online && ["online-lobby", "online-connecting", "online-starting"].includes(screen)) {
        // Returning to the lobby before kickoff restores intent.
        online.resume();
      }
    },
    frame(time) {
      const frameStarted = performance.now();
      frameSteps = 0;
      if (previousFrameTime && time > previousFrameTime)
        frameRate = frameRate * 0.9 + (1000 / (time - previousFrameTime)) * 0.1;
      if (import.meta.env.DEV) presenter.setFps(frameRate);
      capturePresentation();
      const alpha = lifecycle.advance(time, online?.predictionRate ?? 1);
      // Authority snapshots keep arriving even when a local frame-debt pause
      // stops input ticks. Keep the visible court and HUD current while input is paused.
      if (online && lifecycle.paused) {
        if (online.lobby) renderLobby(online.lobby);
        observation = screen === "results" && onlineVictory ? onlineVictory.snapshot : online.observe();
        observeMusic();
        pendingEvents.push(...online.drainEvents());
        updateHud();
      }
      const interpolateFrame = screen === "play" && !lifecycle.paused;
      const covered = matchSurface() ? online?.coveredObservation(time) : null;
      if (!interpolateFrame) frameInterpolation.reset();
      const source = presentationView(observation);
      let state = covered?.state ?? (interpolateFrame
        ? frameInterpolation.drawCaptured(source, time, alpha) : source);
      const sampleTick = covered?.tick ?? (interpolateFrame ? Math.max(0, observation.tick - 1 + alpha) : observation.tick);
      if (online && !covered) state = online.presentFrame(state, observation, sampleTick);
      if (covered) updateHud(state);
      const renderEvents = covered ? pendingEvents.filter(event => event.tick <= covered.tick)
        : snowballViewEvents(source, pendingEvents);
      const weatherActive = !document.hidden && (interpolateFrame || !!covered);
      const showSnowballLocal = !covered && showsSnowballLocal(state);
      updateOpeningGuide(state, showSnowballLocal);
      const snowAction = updateSnowballHud(state, showSnowballLocal, renderEvents);
      updateMoves(snowAction, !!covered);
      displayedObservation = state;
      syncCourt();
      if (cameraEdit && (screen !== "pause" || online && online.status !== "joined")) dismissCameraEdit();
      navigateSnowballTrialSetup();
      navigateSnowballPause();
      if (screen === "pause") updateCameraControl();
      applyCameraCut();
      // Range input events update the draft. Resolve the latest values once for this frame.
      syncCamera();
      prepareCamera(state);
      const present = (events: readonly CryptballEvent[], animateWeather = weatherActive) => presenter.render(
        state, events, prefs.reducedMotion,
        online && state.sportId === "snowball-teams" ? snowballTeamNames :
          Object.fromEntries((online?.lobby?.seats ?? []).map(seat=>[online?.controllerOwners.find(controller=>controller.id===seat.id)?.playerId ?? seat.playerId,seat.name])),
        covered?.tick ?? online?.presentationTick ?? sampleTick,
        covered ? 1 : online?.ballCorrectionAlpha(prefs.reducedMotion) ?? 1,
        animateWeather,
        openingGuide.hasPlayerMarker,
        showSnowballLocal,
        showSnowballLocal ? crossingCue : null,
        snowAction,
        court.ready && matchSurface(),
      );
      const courtFrame = present(renderEvents);
      pendingEvents = covered ? pendingEvents.filter(event => event.tick > covered.tick) : [];
      const measureCourt = !trialWarmFrames && rendererOverride !== "three" && screen === "play" && !lifecycle.paused && !document.hidden &&
        overlay.hidden && orientationGate.hidden && !online?.openingTicksRemaining;
      if (!measureCourt) court.suspendMeasurement();
      lastCourtFrame = courtFrame;
      redrawPresentation = () => { lastCourtFrame = present([], false); };
      renderCourt(courtFrame, measureCourt ? time : undefined);
      // First draws may compile new materials. Rebase the local clock across
      // submission and GPU presentation without cancelling held input.
      if (trialWarmFrames > 0 && !online) {
        trialWarmFrames--;
        if (screen === "play" && !lifecycle.paused) lifecycle.resume();
      }
      syncTrialSurface(state, courtFrame);
      positionOpeningGuide(state);
      drawSnowStatus(state, snowAction);
      drawTouchCues();
      performanceDiagnostics.submittedRender();
      if (performanceDiagnostics.enabled && time - diagnosticMetadataAt >= 1000) {
        diagnosticMetadataAt = time;
        const playback = online?.diagnostics;
        performanceDiagnostics.setMetadata({ mode: sportId, online: !!online,
          ...atlasPageStats(), ...audio.diagnostics, gamepadReadFailures: pad.readFailures,
          viewportWidth: innerWidth, viewportHeight: innerHeight, devicePixelRatio,
          focused: document.hasFocus(), hidden: document.hidden, inputSuspended: online?.suspended ?? false,
          coveredBufferUnderruns: playback?.coveredBufferUnderruns ?? 0,
          coveredBufferDelayMs: playback?.coveredBufferDelayMs ?? null,
          coveredBufferTick: playback?.coveredBufferTick ?? null,
          refreshHz: frameRate, canvasWidth: canvas.width, canvasHeight: canvas.height,
          courtRenderer: canvas.dataset.courtRenderer ?? "classic",
          courtRendererStatus: rendererStatus,
          courtDrawCalls: Number(canvas.nextElementSibling?.getAttribute("data-calls") ?? 0),
          courtTriangles: Number(canvas.nextElementSibling?.getAttribute("data-triangles") ?? 0),
          inputTiming: "Command application is linked to render submission by session/epoch/generation/sequence; physical captures remain unlinked." });
      }
      performanceDiagnostics.frame(time, frameSteps, performance.now() - frameStarted);
      if (screen === "finishing") { finishingElapsed += Math.max(0,Math.min(50,time-previousFrameTime)); if(finishingElapsed>=1500) showResults(); }
      if (screen === "starting" && startingReady) {
        if (!document.hidden && orientationGate.hidden && court.warmed(time - previousFrameTime, rendererOverride === "three")) {
          screen = "play";
          overlay.hidden = true;
          lifecycle.resume();
          updateHud();
          canvas.focus();
        }
      }
      previousFrameTime = time;
      lifecycle.schedule();
    },
    cancelInput(reason) {
      if (reason === "frame-error") {
        resetInputs();
        online?.releaseInput();
      } else cancel();
    },
    onFrameError(error) {
      screen = "frame-error";
      syncCourt();
      onlineJoinGeneration++;
      pendingEvents = [];
      orientationGate.hidden = true;
      friendsPanel.hidden = true;
      game.inert = false;
      notice.textContent = "";
      prompt.textContent = "";
      menu("Game stopped", "Reload the game to continue.", [["Reload game", refreshGame]]);
      online?.disconnectForReload();
      online = null;
      audio.engine.pause();
      console.error("Crypt Games frame failed", error);
    },
    onPause() {
      if (screen === "play") pause();
    },
    onDebt() {
      if (screen !== "play") return;
      if (!trialWarmFrames && rendererOverride !== "three" && !document.hidden && !online?.openingTicksRemaining) court.noteDebt(performance.now());
      // During the frozen opening and while spectating, authority can catch
      // the view up after a long frame without replaying any player input.
      if (online && !online.suspended && !document.hidden && (online.spectator || online.openingTicksRemaining))
        lifecycle.resume();
      else pause();
    },
    onPageExit() {
      dispose();
    },
  });
  const button = (label: string, action: () => void, primary = false) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    if (primary) b.className = "primary";
    b.addEventListener(
      "click",
      () => {
        if (["Ready", "Start match", "Start with bots", "Play next", "Play again"].includes(label)) requestLandscape();
        void audio.engine.unlock();
        action();
      },
      { signal },
    );
    return b;
  };
  function menu(
    title: string,
    description: string,
    actions: [string, () => void][],
    eyebrow = "CRYPTBALL",
    focusPrimary = true,
    retainedLineup?: HTMLElement,
  ) {
    dismissCameraEdit(false);
    if (screen !== "settings") settingsRendererStatus = undefined;
    overlay.className = "";
    game.dataset.menu = ["title", "online-lobby", "online-choice", "friends", "friends-directory", "snow-character-setup", "online-name"].includes(screen) ? "setup" : "other";
    scoreboard.hidden = !["play", "pause"].includes(screen);
    if (screen !== "loading" && screen !== "frame-error") resize();
    overlay.hidden = false;
    trialHud.hidden = true;
    snowButtons.hidden = true;
    touchCues.hidden = true;
    modeHud.hidden = true;
    moves.hide();
    if (retainedLineup) {
      for (const child of Array.from(overlay.children)) {
        if (child !== retainedLineup) child.remove();
      }
    } else overlay.replaceChildren();
    const e = document.createElement("p");
    e.className = "eyebrow";
    e.textContent = eyebrow;
    const h = document.createElement(
      title === "CRYPT GAMES" || SPORT_IDS.some((id) => SPORTS[id].label.toUpperCase() === title)
        ? "h1"
        : "h2",
    );
    h.textContent = title;
    const p = document.createElement("p");
    p.textContent = description;
    const buttons = document.createElement("div");
    buttons.className = "menu-actions";
    actions.forEach(([label, fn], i) =>
      buttons.append(button(label, fn, i === 0)),
    );
    const header = document.createDocumentFragment();
    if (eyebrow) header.append(e);
    header.append(h);
    if (description) header.append(p);
    overlay.prepend(header);
    overlay.append(buttons);
    h.tabIndex = -1;
    overlay.setAttribute("aria-label", title);
    if (focusPrimary) (buttons.firstElementChild as HTMLElement)?.focus();
  }
  function localTeams(): TeamSelection {
    return isSnowballSport(sportId) ? DEFAULT_TEAM_IDS : resolveTeamSelection(prefs.teamId, prefs.opponentId);
  }
  function teamIcon(id: TeamId) {
    const img = document.createElement("img");
    img.src = TEAMS[id].icon;
    img.alt = "";
    img.className = "team-icon";
    return img;
  }
  function clearFriendsAddress() {
    const url = new URL(location.href);
    url.searchParams.delete("group");
    url.searchParams.delete("court");
    if (url.href !== location.href) history.replaceState(null, "", url);
  }
  function title() {
    if (snowballTrialChoice !== "frostwood") snowballTrialChoice = "yard";
    if (isSnowballSport(sportId)) { sportId = "snowball"; snowballSide = 0; preferredOnlineSide = undefined; }
    releaseLandscape();
    if (friendsSession) {
      clearFriendsAddress();
      rememberCourt();
      void friendsSession.leave(); friendsSession = null;
    }
    directory = null; friendsPanel.hidden = true;
    prefs.teamId = TEAM_IDS[Math.floor(Math.random()*TEAM_IDS.length)]!;
    prefs.opponentId = resolveTeamSelection(prefs.teamId, TEAM_IDS[Math.floor(Math.random()*TEAM_IDS.length)]!)[1];
    onlineJoinGeneration++;
    if (online) {
      void online.leave();
      online = null;
    }
    session = createCryptballSession({ mode: "match", sportId, teamIds: localTeams(), seed: guardianSeed });
    observation = session.observe();
    canvas.setAttribute("aria-label", `${sport().label} court`);
    onlineLobbyKey = "";
    notice.textContent = "";
    screen = "title";
    void presenter.loadSport(observation.sportId).catch((error) => {
      if (screen === "title") notice.textContent = String(error);
    });
    updateHud();
    lifecycle.pause();
    audio.titleCue();
    prompt.textContent = "";
    menu(
      "CRYPT GAMES",
      "",
      [
        ["Single player", () => isSnowballSport(sportId) ? snowballSetup("match") : start("match")],
        ["Play online", onlineChoices],
        ["Practice", () => sportId === "crypt-guardian" ? guardianPracticeSetup() : isSnowballSport(sportId) ? snowballSetup("practice") : start("practice")],
        ["Settings", () => settings("title")],
        ["Credits", credits],
      ],
      "",
    );
    overlay.className = "setup-menu title-menu";
    const heading = overlay.querySelector("h1")!;
    const headingText = document.createElement("span");
    headingText.className = "visually-hidden";
    headingText.textContent = "CRYPT GAMES";
    const logo = document.createElement("img");
    logo.className = "crypt-games-logo";
    logo.src = `${import.meta.env.BASE_URL}assets/crypt-menu-v2/logo.webp`;
    logo.alt = "";
    logo.width = 2160;
    logo.height = 720;
    heading.replaceChildren(headingText, logo);
    const decorateActivity = (choice: HTMLButtonElement, id: SportId | "shuffle", label: string, description: string) => {
      const artwork = document.createElement("img");
      artwork.className = "activity-art";
      artwork.src = `${import.meta.env.BASE_URL}assets/crypt-menu-v2/${id}.webp`;
      artwork.alt = "";
      artwork.draggable = false;
      const nameplate = document.createElement("span");
      nameplate.className = "activity-nameplate";
      const name = document.createElement("span");
      name.className = "activity-name";
      name.id = `activity-${id}-name`;
      name.textContent = label;
      const subtitle = document.createElement("small");
      subtitle.id = `activity-${id}-description`;
      subtitle.textContent = description;
      nameplate.append(name, subtitle);
      choice.replaceChildren(artwork, nameplate);
      choice.setAttribute("aria-labelledby", name.id);
      choice.setAttribute("aria-describedby", subtitle.id);
    };
    const selector = document.createElement("fieldset");
    selector.className = "sport-selector";
    const legend = document.createElement("legend");
    legend.textContent = "Choose a sport";
    selector.append(legend);
    for (const id of menuSportIds) {
      const choice = button(SPORTS[id].label, () => {
        shuffle = false;
        sportId = id;
        const url = new URL(location.href);
        url.searchParams.set("sport", id);
        url.searchParams.delete("room");
        history.replaceState(null, "", url);
        title();
        overlay
          .querySelector<HTMLButtonElement>(`[data-sport="${id}"]`)
          ?.focus();
      });
      decorateActivity(choice, id, SPORTS[id].label, ({cryptball:"Arena ball",cryptkick:"Soccer","rift-volley":"Volleyball",cryptcheck:"Hockey","crypt-dodge":"Dodgeball",snowball:"Winter yard · Battle Royale or Teams","crypt-guardian":"Solo boss battle"})[id]);
      choice.dataset.sport = id;
      choice.setAttribute("aria-pressed", String(id === sportId && !shuffle));
      selector.append(choice);
    }
    const shuffleChoice=button("Crypt Shuffle",()=>{
      shuffle=true;sportId="cryptball";title();
      overlay.querySelector<HTMLButtonElement>('[data-sport="shuffle"]')?.focus();
    });
    decorateActivity(shuffleChoice, "shuffle", "Crypt Shuffle", "Five sports · changes after each match");
    shuffleChoice.setAttribute("aria-pressed",String(shuffle));shuffleChoice.dataset.sport="shuffle";selector.append(shuffleChoice);
    overlay.insertBefore(selector, overlay.querySelector(".menu-actions"));
    const actions = overlay.querySelector<HTMLElement>(".menu-actions")!;
    if (sportId === "crypt-guardian") {
      (actions.children[1] as HTMLButtonElement).disabled = true;
    }
    const utilities = document.createElement("div"); utilities.className = "menu-utilities";
    while (actions.children.length > 2) utilities.append(actions.children[2]!);
    overlay.append(utilities);
  }
  function onlineChoices() {
    screen = "online-choice";
    menu("Play online", "Play remotely with other players. Find a public match or share a friends lobby.", [
      ["Find a match", () => joinOnline("quick")],
      ["Play with friends", friends],
      ["Back", title],
    ]);
    overlay.className = "online-choice-menu";
    if (isSnowballSport(sportId)) {
      overlay.insertBefore(snowballVariant(), overlay.querySelector(".menu-actions"));
    }
  }
  function needsGameRefresh(message: string) {
    return /dynamically imported module|importing a module script failed|refresh to update crypt(?:ball| games)/i.test(message);
  }
  function refreshGame() { location.reload(); }
  function onlineFailure(message: string, retry = () => joinOnline("quick")) {
    screen = "online-error";
    notice.textContent = "";
    menu("Online play unavailable", multiplayerFailureDetail(message), [
      needsGameRefresh(message) ? ["Refresh game", refreshGame] : ["Retry matchmaking", retry],
      ["Single player", () => isSnowballSport(sportId) ? snowballSetup("match") : start("match")],
      ["Back", title],
    ]);
  }
  function multiplayerFailureDetail(message: string) {
    if (needsGameRefresh(message)) return "Refresh the game to load the current version.";
    if (!/failed to fetch|networkerror|load failed/i.test(message)) return message;
    return ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)
      ? "Cannot reach the multiplayer service. Start npm run dev:cryptball:online and try again."
      : "Cannot reach the multiplayer service. Check your connection and try again. If the problem continues, the game host may need to check the service.";
  }
  function friends(groupKey?: string, courtId?: string) {
    screen = "friends";
    menu(
      "Your name",
      courtId ? "Enter your name to join your friend’s court." : "Shown in the lobby and above your athlete. Up to 24 characters.",
      [["Back", () => {
        if (groupKey) clearFriendsAddress();
        onlineChoices();
      }]],
      isSnowballSport(sportId) ? onlineSportLabel(sportId).toUpperCase() : undefined,
    );
    playerNameForm(courtId ? "Join court" : groupKey ? "Join group" : "Continue", isSnowballSport(sportId), () => {
      void enterFriends(groupKey, courtId);
    });
    if (isSnowballSport(sportId)) {
      // Match the court lobby's winter backdrop instead of whichever arena loaded behind the menu.
      overlay.classList.add("snowball-invite");
      overlay.style.setProperty("--snowball-lobby-art", `url("${import.meta.env.BASE_URL}assets/crypt-menu-v2/snowball.webp")`);
    }
  }
  function playerNameForm(label: string, chooseCharacter: boolean, submitName: () => void) {
    const form = document.createElement("form");
    form.className = "room-entry";
    const name = document.createElement("input");
    name.required = true;
    name.maxLength = 24;
    name.value = playerName;
    if (chooseCharacter && !name.value) {
      try { name.value = sessionStorage.getItem("cryptball-friends-name") ?? ""; } catch {}
    }
    name.placeholder = "Player name";
    name.setAttribute("aria-label", "Player name");
    const submit = document.createElement("button");
    submit.type = "submit";
    submit.textContent = label;
    if (chooseCharacter) {
      overlay.classList.add("snow-character-setup");
      submit.className = "primary";
      overlay.querySelector(".menu-actions button")?.classList.remove("primary");
    }
    form.append(name);
    if (chooseCharacter) {
      let card = preferredCharacter();
      if (sportId === "snowball-teams") {
        form.append(onlineSidePreference(() => {
          const updated = preferredCharacter();
          card.replaceWith(updated);
          card = updated;
        }));
      }
      form.append(card);
    }
    form.append(submit);
    if (chooseCharacter) overlay.insertBefore(form, overlay.querySelector(".menu-actions"));
    else overlay.append(form);
    name.focus({ preventScroll: true });
    form.addEventListener("submit", event => {
      event.preventDefault();
      const entered = name.value.trim();
      if (!entered) return;
      playerName = entered;
      try { sessionStorage.setItem("cryptball-friends-name", playerName); } catch {}
      submitName();
    }, { signal });
  }
  async function enterFriends(groupKey?: string, courtId?: string) {
    try {
      sessionStorage.setItem("cryptball-friends-name", playerName);
    } catch {}
    screen = "friends-connecting";
    menu("Joining your friends", courtId ? "Opening the invited court…" : "Connecting to the group…", [["Cancel", () => {
      clearFriendsAddress();
      restoringGroupCourt = false;
      title();
    }]]);
    const generation = ++onlineJoinGeneration;
    let firstDirectory = true;
    let loadingFriends = true;
    try {
      const { createFriendsSession } = await import("./online/friends");
      loadingFriends = false;
      if (generation !== onlineJoinGeneration || disposed) return;
      const next = createFriendsSession(
        (value) => {
          if (friendsSession !== next) return;
          directory = value;
          renderFriendsPanel();
          if (!firstDirectory) {
            if (!online && screen === "friends-directory") renderDirectory();
            return;
          }
          firstDirectory = false;
          const restore = restoringGroupCourt;
          restoringGroupCourt = false;
          if (restore) {
            try {
              const saved = JSON.parse(sessionStorage.getItem(rememberedCourtKey(value.groupKey)) ?? "null");
              if (saved && isSportId(saved.sportId) && typeof saved.courtId === "string" &&
                  (!courtId || saved.courtId === courtId)) {
                if (saved.sportId === "snowball-teams" && (saved.preferredSide === 0 || saved.preferredSide === 1))
                  preferredOnlineSide = saved.preferredSide;
                void joinFriendsCourt(saved.sportId, saved.courtId,
                  saved.intent === "watch" || saved.intent === "queue" ? saved.intent : "play",
                  false, false, true);
                return;
              }
            } catch {}
          }
          if (courtId) {
            rememberCourt();
            const court = value.courts.find(entry => entry.courtId === courtId);
            if (court && court.phase !== "closing") {
              const canPlay = court.phase === "waiting" && court.participants.length < court.capacity;
              if (canPlay || court.spectators < court.watcherCapacity) {
                void joinFriendsCourt(court.sportId, courtId, canPlay ? "play" : "watch");
                return;
              }
              notice.textContent = "The invited court is full. Choose another court below.";
            } else {
              notice.textContent = "The invited court has closed. Choose another court below.";
            }
          }
          renderDirectory();
        },
        (message) => {
          if (friendsSession === next) notice.textContent = message;
        },
      );
      friendsSession = next;
      await next.connect(playerName, groupKey);
      if (friendsSession !== next || disposed) {
        await next.leave();
        return;
      }
    } catch (error) {
      if (generation === onlineJoinGeneration) {
        const message = error instanceof Error ? error.message : String(error);
        if (
          error instanceof Error &&
          error.message.includes("group session expired")
        ) {
          restoringGroupCourt = false;
          friends(groupKey, courtId);
          notice.textContent = error.message;
          return;
        }
        screen = "friends-error";
        // A deployed build can remove a lazy chunk while this tab is open.
        // Re-importing its old URL cannot recover the current client.
        const refresh = loadingFriends || needsGameRefresh(message);
        menu(
          "Group unavailable",
          loadingFriends
            ? "The friends lobby could not load. Refresh the game to load the current version."
            : multiplayerFailureDetail(message),
          [
            refresh
              ? ["Refresh game", refreshGame]
              : ["Retry", () => void enterFriends(groupKey, courtId)],
            ["Back", title],
          ],
        );
      }
    }
  }
  function directoryContents(container: HTMLElement) {
    if (!directory) return;
    const currentCourt = online?.lobby?.roomId;
    const snowballCourt = online?.lobby && isSnowballSport(online.lobby.sportId) ? currentCourt : undefined;
    const roster = document.createElement("p");
    roster.className = "friends-members";
    const inCourts = new Set(directory.courts.flatMap(court =>
      [...court.participants, ...court.watchers].map(member => member.memberId)));
    const browsing = directory.members.filter(member => !inCourts.has(member.memberId));
    if (browsing.length && !snowballCourt) {
      roster.textContent = `In the lobby · ${browsing.map(member => member.name).join(", ")}`;
      container.append(roster);
    }
    const sports = menuSportIds.filter(id => id !== "crypt-guardian").map(id => {
      const courts = directory!.courts.filter(court => court.sportId === id ||
        id === "snowball" && court.sportId === "snowball-teams");
      const needsOne = courts.some(court => court.phase === "waiting" &&
        court.participants.filter(player => player.connected).length === 1);
      return { id, courts, priority: needsOne ? 0 : courts.length ? 1 : 2 };
    });
    // A Slack arrival should see the person waiting for an opponent first.
    for (const { id, courts } of sports.sort((a, b) => a.priority - b.priority)) {
      const section = document.createElement("section");
      section.className = "friends-sport";
      section.dataset.lobbyScope = id;
      const heading = document.createElement("h3");
      heading.textContent = SPORTS[id].label;
      section.append(heading);
      for (const court of courts) {
        if (court.courtId === snowballCourt) continue;
        const row = document.createElement("div");
        row.className = "friends-court";
        row.dataset.lobbyScope = court.courtId;
        const description = document.createElement("p");
        const present = court.participants.filter(
          (player) => player.connected,
        ).length;
        const waiting = court.phase === "waiting";
        const winter = isSnowballSport(court.sportId);
        const canJoin = waiting && court.participants.length < court.capacity;
        const canWatch = court.spectators < court.watcherCapacity;
        const minimum = court.sportId === "snowball-teams" ? 4 : 2;
        const status = waiting && present < minimum && (!winter || canJoin)
          ? `Needs ${minimum - present}` : winter ? {
            waiting: "Waiting", countdown: "Starting", playing: "In play", results: "Results", closing: "Closing",
          }[court.phase] : court.phase;
        const names = court.participants.map((player) =>
          player.connected ? player.name : `${player.name} (reconnecting)`,
        );
        description.textContent = [
          `Court ${court.number}`,
          ...(id === "snowball" ? [snowballVariantName(court.sportId)] : []),
          status,
          `${present}/${court.capacity} players`,
          ...names,
          ...(!winter && court.watchers.length ? [`Watching · ${court.watchers.map(w => w.name).join(", ")}`] : []),
        ].join(" · ");
        row.append(description);
        if (winter) {
          const viewers = document.createElement("p");
          viewers.className = "friends-court-viewers";
          viewers.textContent = [watcherCount(court.spectators), ...[...court.watchers]
            .sort((a, b) => (a.queuePosition ?? Number.MAX_SAFE_INTEGER) - (b.queuePosition ?? Number.MAX_SAFE_INTEGER))
            .map(watcher => `${watcher.name}${watcher.queuePosition === undefined ? "" : ` (#${watcher.queuePosition} in line)`}${watcher.connected ? "" : " (reconnecting)"}`),
          ].join(" · ");
          row.append(viewers);
        }
        if (currentCourt === court.courtId) {
          const current = document.createElement("span");
          current.textContent = "Your court";
          row.append(current);
        } else if (court.phase !== "closing") {
          if (canJoin) {
            row.append(
              button(
                "Join court",
                () => void joinFriendsCourt(court.sportId, court.courtId, "play"),
              ),
            );
          }
          if (winter && !canJoin && !canWatch) {
            const unavailable = document.createElement("span");
            unavailable.className = "friends-court-full";
            unavailable.textContent = "Court full";
            row.append(unavailable);
          } else if (court.watcherCapacity > 0) {
            const watch = button(
              canWatch ? "Watch" : "Viewing full",
              () => void joinFriendsCourt(court.sportId, court.courtId, "watch"),
            );
            watch.disabled = !canWatch;
            row.append(watch);
            if ((!waiting || winter && !canJoin) && canWatch) {
              row.append(button(
                "Play next",
                () => void joinFriendsCourt(court.sportId, court.courtId, "queue"),
              ));
            }
          }
        }
        section.append(row);
      }
      if (id === "snowball") {
        section.append(onlineSidePreference());
        const actions = document.createElement("div");
        actions.className = "friends-snowball-actions";
        for (const mode of ["snowball", "snowball-teams"] as const) {
          if (!online) actions.append(button(`Play ${snowballVariantName(mode)}`, () => void joinFriendsCourt(mode)));
          actions.append(button(`New ${snowballVariantName(mode)} court`, () => void joinFriendsCourt(mode, undefined, "play", true)));
        }
        section.append(actions);
      } else if (courts.length) {
        section.append(
          button(
            `New ${SPORTS[id].label} court`,
            () => void joinFriendsCourt(id, undefined, "play", true),
          ),
        );
      } else {
        section.append(
          button(`Play ${SPORTS[id].label}`, () => void joinFriendsCourt(id)),
        );
      }
      container.append(section);
    }
  }
  function rememberFocus(container: HTMLElement) {
    const active = document.activeElement;
    if (!(active instanceof HTMLButtonElement) || !container.contains(active))
      return null;
    return { text: active.textContent, scope: active.closest<HTMLElement>("[data-lobby-scope]")?.dataset.lobbyScope };
  }
  function restoreFocus(container: HTMLElement, focus: ReturnType<typeof rememberFocus>) {
    if (!focus) return;
    const candidates = container.querySelectorAll<HTMLButtonElement>("button");
    Array.from(candidates).find(action =>
      action.textContent === focus.text &&
      action.closest<HTMLElement>("[data-lobby-scope]")?.dataset.lobbyScope === focus.scope
    )?.focus({ preventScroll: true });
  }
  function renderDirectory() {
    if (!directory) return;
    setFriendsAddress();
    const focus = rememberFocus(overlay);
    screen = "friends-directory";
    menu("Friends lobby", "", [
      ["Copy lobby link", () => void copyFriendsInvite()],
      ["Leave group", title],
    ]);
    overlay.className = "setup-menu friends-directory";
    const contents = document.createElement("div");
    contents.className = "friends-courts";
    directoryContents(contents);
    overlay.append(contents);
    restoreFocus(overlay, focus);
  }
  type CourtAddress = Pick<Lobby, "roomId" | "sportId">;
  // Court links name their sport so an invited friend sees that arena while entering a name.
  function friendsAddress(url: URL, court?: CourtAddress) {
    url.searchParams.delete("room");
    url.searchParams.delete("sport");
    if (directory) url.searchParams.set("group", directory.groupKey);
    if (court) {
      url.searchParams.set("court", court.roomId);
      url.searchParams.set("sport", court.sportId);
    } else url.searchParams.delete("court");
    return url;
  }
  function setFriendsAddress(court?: CourtAddress) {
    const url = friendsAddress(new URL(location.href), court);
    if (url.href !== location.href) history.replaceState(null, "", url);
  }
  async function copyFriendsInvite(court?: CourtAddress) {
    const url = friendsAddress(new URL(location.pathname, location.origin), court);
    try {
      await navigator.clipboard.writeText(url.href);
      const message = court ? "Court link copied" : "Group invite copied";
      notice.textContent = message;
      if (isSnowballSport(sportId))
        setTimeout(() => { if (notice.textContent === message) notice.textContent = ""; }, 2500);
    } catch {
      notice.textContent = url.href;
    }
  }
  function renderFriendsPanel(collapse = false) {
    const focus = rememberFocus(friendsPanel);
    const focusedQueue = document.activeElement === friendsPanel.querySelector('[data-focus-key="watcher-queue"]');
    const summaryFocused =
      document.activeElement === friendsPanel.querySelector("summary");
    const oldDetails = friendsPanel.querySelector("details");
    const wasOpen = !collapse && (oldDetails?.open ?? false);
    const scroll = wasOpen ? oldDetails?.scrollTop ?? 0 : 0;
    friendsPanel.replaceChildren();
    friendsPanel.hidden = !friendsSession || !online;
    if (friendsPanel.hidden || !online) return;
    const lobby = online.lobby;
    const winter = !!lobby && isSnowballSport(lobby.sportId);
    friendsPanel.classList.toggle("winter-friends-panel", winter);
    const details = document.createElement("details");
    details.open = wasOpen;
    const summary = document.createElement("summary");
    summary.textContent = "Friends & courts";
    details.append(summary);
    details.addEventListener(
      "toggle",
      () => {
        if (details.open) cancel();
      },
      { signal },
    );
    if (lobby) details.append(button("Copy court link", () => void copyFriendsInvite(lobby)));
    details.append(button("Leave court", leaveFriendsCourt));
    if (online.spectator && !winter) {
      const watching = document.createElement("p");
      watching.textContent = "Watching · read only";
      watching.className = "watching-status";
      details.append(watching);
    }
    game.dataset.spectator = String(online.spectator);
    const viewers = lobby?.spectators ?? [];
    const viewer = viewers.find(viewer => viewer.id === online?.participantId);
    const queued = viewer?.queued === true;
    if (winter) {
      const position = lobby.queue?.indexOf(online.participantId ?? "") ?? -1;
      const role = online.spectator ? position >= 0 ? `#${position + 1} in line` : "Watching" : "";
      summary.textContent = ["Court", watcherCount(viewers.length), role].filter(Boolean).join(" · ");
      if (screen !== "online-lobby" && screen !== "results") {
        if (viewer) {
          const action = button(queued ? "Leave queue" : "Play next", toggleSnowballQueue);
          action.dataset.focusKey = "watcher-queue";
          action.setAttribute("aria-disabled", String(!viewer.connected || online.status !== "joined" || online.queueRequestPending));
          details.append(action);
        }
        details.append(renderCourtWatchers(lobby, online.participantId));
      }
    } else summary.textContent = online.spectator
      ? queued ? "Watching · Queued for next match" : "Watching · Friends & courts"
      : "Friends & courts";
    if (!winter && queued && notice.textContent?.includes("Requesting"))
      notice.textContent =
        "Queued for the next match. This match remains watch only.";
    const elsewhere = directory?.courts.find(court =>
      court.courtId !== online?.lobby?.roomId && (court.participants.length || court.watchers.length));
    if (elsewhere && !winter) {
      const activity = document.createElement("small");
      const names = [...elsewhere.participants, ...elsewhere.watchers].map(person => person.name);
      activity.textContent = `${onlineSportLabel(elsewhere.sportId)} · ${names.join(", ")}`;
      summary.append(activity);
    }
    if (!winter && online.spectator && screen !== "results")
      details.append(
        button(
          online.lobby?.spectators?.find(
            (viewer) => viewer.id === online?.participantId,
          )?.queued
            ? "Queued for next match"
            : "Play next",
          () => {
            online?.playNext();
            notice.textContent = "Requesting a place in the next match…";
          },
        ),
      );
    if (!winter && queued)
      Array.from(details.querySelectorAll<HTMLButtonElement>("button"))
        .find((action) => action.textContent === "Queued for next match")
        ?.setAttribute("disabled", "");
    directoryContents(details);
    friendsPanel.append(details);
    details.scrollTop = scroll;
    restoreFocus(friendsPanel, focus);
    if (focusedQueue) (details.querySelector<HTMLElement>('[data-focus-key="watcher-queue"]') ?? summary).focus({ preventScroll: true });
    if (summaryFocused) summary.focus();
  }
  function toggleSnowballQueue() {
    if (!online?.lobby) return;
    online.toggleNextMatchQueue();
    renderLobby(online.lobby);
    renderFriendsPanel();
  }
  function rememberCourt(lobby?: Lobby) {
    if (!directory) return;
    if (lobby) setFriendsAddress(lobby);
    const key = rememberedCourtKey(directory.groupKey);
    try {
      if (!lobby) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, JSON.stringify({
        sportId: lobby.sportId, courtId: lobby.roomId,
        intent: rememberedCourtIntent(lobby, online?.participantId),
        ...(lobby.sportId === "snowball-teams" && { preferredSide: preferredOnlineSide }),
      }));
    } catch {}
  }
  function rememberedCourtIntent(lobby: Lobby | undefined, participantId: string | null | undefined): CourtIntent {
    if (lobby?.seats.some(seat => seat.id === participantId)) return "play";
    if (lobby && isSnowballSport(lobby.sportId) && participantId && lobby.queue?.includes(participantId)) return "queue";
    return "watch";
  }
  type ViewRecovery = "interrupted" | "restoring-queue";
  function retryFriendsView(id: SportId, courtId: string, intent: CourtIntent, generation: number, recovery: ViewRecovery) {
    // The old connection can reserve a full court's last viewer slot for 15 seconds.
    const delays = recovery === "restoring-queue" ? [2000, 4000, 10000] : [1000, 2000, 3000];
    const delay = delays[watcherRetry];
    if (delay === undefined) return false;
    const request = courtRequest;
    const retry = ++watcherRetry;
    notice.textContent = recovery === "restoring-queue"
      ? `Waiting for your old connection to release the viewing spot… (${retry}/${delays.length})`
      : `Reconnecting your view… (${retry}/${delays.length})`;
    setTimeout(() => {
      if (generation === onlineJoinGeneration && request === courtRequest && friendsSession)
        void joinFriendsCourt(id, courtId, intent, false, recovery);
    }, delay);
    return true;
  }
  function leaveFriendsCourt() {
    releaseLandscape();
    rememberCourt();
    onlineJoinGeneration++;
    const old = online;
    online = null;
    void old?.leave();
    cancel();
    lifecycle.pause();
    friendsPanel.hidden = true;
    renderDirectory();
  }
  async function joinFriendsCourt(
    id: SportId,
    courtId?: string,
    intent: CourtIntent = "play",
    newCourt = false,
    recovering: false | ViewRecovery = false,
    restore = false,
  ) {
    if (!friendsSession || (courtId && online?.lobby?.roomId === courtId)) return;
    if (courtId && pendingCourt?.courtId === courtId && pendingCourt.intent === intent && pendingCourt.generation === onlineJoinGeneration) return;
    const target = courtId ? { courtId, intent, generation: onlineJoinGeneration } : null;
    pendingCourt = target;
    const request = ++courtRequest;
    let generation = onlineJoinGeneration;
    if (!recovering) watcherRetry = 0;
    let next: OnlineSession | null = null;
    const owner = friendsSession;
    const avatar = isSnowballSport(id) ? { skin: prefs.skin } : undefined;
    const current = () =>
      generation === onlineJoinGeneration &&
      request === courtRequest &&
      friendsSession === owner &&
      !disposed;
    const source = online;
    try {
      const { createOnlineSession } = await import("./online/session");
      if (!current()) return;
      const reservation = restore
        ? null
        : await friendsSession.court(id, courtId, intent, newCourt, avatar,
            id === "snowball-teams" ? preferredOnlineSide : undefined);
      if (!current()) return;
      if (!source) notice.textContent = "Opening court…";
      next = createOnlineSession({
        name: playerName,
        sportId: id,
        onTeamError: (message) => { if (current() && online === next) showLobbyError(message); },
        autoReady: false,
        groupKey: directory?.groupKey,
        onStatus: (status) => {
          if (online !== next || generation !== onlineJoinGeneration) return;
          if (status !== "joined") dismissCameraEdit();
          if (status === "reconnecting")
            notice.textContent = reconnectingDescription();
          else if (status === "joined") notice.textContent = "";
          if (isSnowballSport(id) && status !== "left" && next?.lobby) {
            renderLobby(next.lobby);
            renderFriendsPanel();
          }
        },
        onCourtLeave: (code) => {
          if (online !== next || generation !== onlineJoinGeneration) return;
          if (code === 4000 && transferringCourt === online) return;
          const retryCourt = online?.lobby?.roomId;
          const wasWatching = online?.spectator;
          const retryIntent = rememberedCourtIntent(online?.lobby ?? undefined, online?.participantId);
          online = null;
          lifecycle.pause();
          friendsPanel.hidden = true;
          renderDirectory();
          // Colyseus also emits 4003 locally after its reconnect attempts run out.
          const viewInterrupted = code === 4001 || (isSnowballSport(id) && code === 4003);
          if (!(viewInterrupted && wasWatching && retryCourt && retryFriendsView(id, retryCourt, retryIntent, generation, "interrupted"))) {
            rememberCourt();
            notice.textContent =
              code === 4002
                ? "The match ended. You’re back in your friends lobby."
                : "Back in your friends lobby. Choose a court to reconnect.";
          }
        },
        onLobby: (value) => {
          if (online === next && generation === onlineJoinGeneration) {
            renderLobby(value);
            renderFriendsPanel();
            rememberCourt(value);
          }
        },
        onError: (message) => {
          if (online === next && generation === onlineJoinGeneration)
            notice.textContent = message;
        },
      });
      const candidate = next;
      const previousAdmission = courtAdmission;
      let releaseAdmission!: () => void;
      courtAdmission = new Promise((resolve) => {
        releaseAdmission = resolve;
      });
      await previousAdmission;
      let lostPlayerSeat = false;
      try {
        if (!current()) {
          await candidate.leave();
          return;
        }
        transferringCourt = source;
        if (!restore || !courtId || !(await candidate.reconnectCourt(courtId))) {
          lostPlayerSeat = restore && intent === "play" && isSnowballSport(id);
          await candidate.connectReservation(
            reservation ?? (await owner.court(id, courtId, lostPlayerSeat ? "watch" : intent, false, avatar,
              id === "snowball-teams" ? preferredOnlineSide : undefined)),
          );
        }
        await candidate.waitForCourtReady();
        if (!current()) {
          await candidate.leave();
          return;
        }
        if (candidate.status === "left" || candidate.status === "interrupted")
          throw Error("The destination court disconnected. Please choose again.");
        generation = ++onlineJoinGeneration;
        online = candidate;
        session = candidate;
        sportId = id;
        shuffle = false;
        onlineLobbyKey = "";
        lifecycle.pause();
        screen = "online-connecting";
        menu("Opening court", "Connecting to your friends…", []);
        if (source && source !== candidate) void source.leave();
      } finally {
        transferringCourt = null;
        // Admission can remove the source on the server before the destination
        // finishes hydrating. Never leave that dead source on screen.
        if (online === source && source && (source.status === "left" || source.status === "interrupted")) {
          online = null;
          rememberCourt();
          lifecycle.pause();
          friendsPanel.hidden = true;
          renderDirectory();
        }
        releaseAdmission();
      }
      if (next.lobby) rememberCourt(next.lobby);
      if (generation !== onlineJoinGeneration) {
        await next.leave();
        return;
      }
      notice.textContent = "";
      if (next.lobby) renderLobby(next.lobby);
      renderFriendsPanel();
      if (restore && intent === "play" && next.spectator && next.lobby?.phase !== "results" &&
          (lostPlayerSeat || !isSnowballSport(id))) {
        notice.textContent = "Your player seat could not be restored. You are watching. Choose Play next to join the next-match queue.";
        const details = friendsPanel.querySelector("details");
        if (details && (!isSnowballSport(id) || screen !== "online-lobby")) details.open = true;
      }
      lifecycle.resume();
      await audio.engine.unlock();
    } catch (error) {
      if (next && online !== next) void next.leave();
      if (current()) {
        const message = error instanceof Error ? error.message : String(error);
        if (needsGameRefresh(message)) {
          screen = "friends-error";
          notice.textContent = "";
          menu("Court unavailable", multiplayerFailureDetail(message), [
            ["Refresh game", refreshGame], ["Back", renderDirectory],
          ]);
          return;
        }
        const restoreQueue = (restore && intent === "queue") || recovering === "restoring-queue";
        const viewFull = /(?:court is full|is already full|room "[^"]+" is locked)/i.test(message);
        if (isSnowballSport(id) && courtId && !online &&
            ((restoreQueue && viewFull && retryFriendsView(id, courtId, intent, generation, "restoring-queue")) ||
             (recovering === "interrupted" && retryFriendsView(id, courtId, intent, generation, recovering)))) return;
        if ((restore || recovering) && !online) rememberCourt();
        notice.textContent = message;
        if (!online) renderDirectory();
      }
    } finally {
      if (pendingCourt === target) pendingCourt = null;
    }
  }
  function snowballVariantName(id: SportId) {
    return id === "snowball-teams" ? "Teams" : "Battle Royale";
  }
  function snowballVariant(refreshLocalSetup?: () => void) {
    const group = document.createElement("fieldset");
    group.className = "snow-mode-options";
    const legend = document.createElement("legend");
    legend.textContent = "Snowball mode";
    group.append(legend);
    for (const id of ["snowball", "snowball-teams"] as const) {
      const choice = button(snowballVariantName(id), () => {
        if (sportId === id) return;
        sportId = id;
        for (const item of group.querySelectorAll("button")) {
          item.setAttribute("aria-pressed", String(item === choice));
        }
        refreshLocalSetup?.();
        overlay.querySelector<HTMLButtonElement>(`[data-focus-key="mode-${id}"]`)?.focus();
      });
      choice.type = "button";
      choice.dataset.focusKey = `mode-${id}`;
      choice.setAttribute("aria-pressed", String(sportId === id));
      group.append(choice);
    }
    return group;
  }
  function snowballSideSelect(selected: 0 | 1, onChange: (side: 0 | 1) => void, seats: Lobby["seats"] = []) {
    const label = document.createElement("label");
    label.className = "snow-side-choice";
    label.textContent = "Side";
    const select = document.createElement("select");
    select.dataset.focusKey = "snow-side";
    select.setAttribute("aria-label", "Side");
    for (const side of [0, 1] as const) {
      const name = TEAMS[DEFAULT_TEAM_IDS[side]].name;
      const full = side !== selected && seats.filter(seat => seat.team === side).length >= sportTeamSize("snowball-teams");
      const option = new Option(full ? `${name} · Full` : name, String(side));
      option.disabled = full;
      select.append(option);
    }
    select.value = String(selected);
    select.onchange = () => {
      const side = select.value === "1" ? 1 : 0;
      select.value = String(selected);
      onChange(side);
    };
    label.append(select);
    return label;
  }
  function onlineSidePreference(refresh?: () => void) {
    const label = document.createElement("label");
    label.className = "snow-side-choice";
    label.textContent = "Preferred team side";
    const select = document.createElement("select");
    select.setAttribute("aria-label", "Preferred team side");
    select.append(new Option("Auto-assign", ""));
    DEFAULT_TEAM_IDS.forEach((id, side) => select.append(new Option(TEAMS[id].name, String(side))));
    select.value = preferredOnlineSide?.toString() ?? "";
    select.onchange = () => {
      preferredOnlineSide = select.value === "" ? undefined : select.value === "1" ? 1 : 0;
      refresh?.();
    };
    label.append(select);
    return label;
  }
  function preferredCharacter(local = false) {
    const teams = sportId === "snowball-teams";
    return characterSelect({
      skin: prefs.skin,
      color: teams ? DEFAULT_TEAM_IDS[local ? snowballSide : preferredOnlineSide ?? 0] : snowballSeatColor(0),
      uniformLabel: local ? undefined : "Uniform assigned at the court",
      onSkin(skin) { prefs.skin = skin; save(); },
      announce: announceSetup,
    });
  }
  function snowballTrialMapOptions() {
    const group = document.createElement("fieldset");
    group.className = "snow-mode-options snowball-trial-maps";
    const legend = document.createElement("legend");
    legend.textContent = "Local trial map";
    group.append(legend);
    const seeds = document.createElement("div");
    seeds.className = "frostwood-seed";
    seeds.hidden = snowballTrialChoice !== "frostwood";
    const seedLabel = document.createElement("label");
    seedLabel.textContent = "Seed";
    const select = document.createElement("select");
    select.setAttribute("aria-label", "Frostwood seed");
    for (const seed of FROSTWOOD_SEEDS) select.add(new Option(String(seed), String(seed)));
    select.value = String(selectedFrostwoodSeed());
    function syncSeedAddress() {
      const url = new URL(location.href);
      if (snowballTrialChoice === "frostwood") url.searchParams.set("snowballSeed", select.value);
      else url.searchParams.delete("snowballSeed");
      if (url.href !== location.href) history.replaceState(history.state, "", url);
    }
    select.onchange = () => {
      frostwoodSeed = Number(select.value);
      syncSeedAddress();
    };
    seedLabel.append(select);
    const shuffle = button("Shuffle seed", () => {
      const alternatives = FROSTWOOD_SEEDS.filter(seed => seed !== frostwoodSeed);
      frostwoodSeed = alternatives[Math.floor(Math.random() * alternatives.length)]!;
      select.value = String(frostwoodSeed);
      syncSeedAddress();
      announceSetup(`Frostwood seed ${frostwoodSeed}`);
    });
    seeds.append(seedLabel, shuffle);
    for (const [id, label] of snowballTrialOptions) {
      const choice = document.createElement("label");
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = "snowball-trial-map";
      radio.value = id;
      radio.checked = snowballTrialChoice === id;
      radio.setAttribute("aria-label", label);
      radio.onchange = () => {
        if (!radio.checked) return;
        snowballTrialChoice = id;
        seeds.hidden = id !== "frostwood";
        syncSeedAddress();
      };
      const text = document.createElement("span");
      const caption = document.createElement("small");
      caption.id = `snowball-trial-${id}-caption`;
      caption.textContent = id === "timber-pass" ? "Walkable hills"
        : id === "frostwood" ? "Seeded hills"
        : id === "lantern-lodge" && concealmentTrial ? CONCEALMENT_LABEL
        : id === "yard" ? "Default" : "Experimental";
      radio.setAttribute("aria-describedby", caption.id);
      text.append(label, caption);
      choice.append(radio, text);
      group.append(choice);
    }
    group.append(seeds);
    return group;
  }
  function snowballSetup(mode: "match" | "practice") {
    screen = "snow-character-setup";
    const teams = sportId === "snowball-teams";
    menu("Snowball Fight", teams ? "Three lives per athlete. First to two rounds."
      : mode === "practice" ? "Start with a packed snowball against seven computers."
      : "Be the last player standing against seven computers.", [
      ["Begin", () => start(mode)],
      ["Back", title],
    ], mode === "practice" ? "PRACTICE" : "SINGLE PLAYER");
    overlay.classList.add("snow-character-setup");
    const actions = overlay.querySelector(".menu-actions");
    overlay.insertBefore(snowballFirstAction(), actions);
    overlay.insertBefore(snowballVariant(() => snowballSetup(mode)), actions);
    if (snowballTrial) {
      overlay.classList.add("snowball-trial-setup");
      overlay.insertBefore(snowballTrialMapOptions(), actions);
    }
    if (teams) {
      const side = snowballSideSelect(snowballSide, selected => {
        snowballSide = selected;
        snowballSetup(mode);
        overlay.querySelector<HTMLSelectElement>('[data-focus-key="snow-side"]')?.focus();
      });
      overlay.insertBefore(side, actions);
      overlay.insertBefore(snowballCameraOption("snowballTeamFollow", true), actions);
    }
    overlay.insertBefore(preferredCharacter(true), actions);
  }
  function navigateSnowballTrialSetup() {
    if (!snowballTrial || !isSnowballSport(sportId) || !orientationGate.hidden ||
        screen !== "title" && screen !== "snow-character-setup") return;
    const command = pad.sampleMenu();
    if (!command || !Object.values(command).some(Boolean)) return;
    usingSnowballPad = true;
    if (command.back && screen === "snow-character-setup") { title(); return; }
    const controls = [...overlay.querySelectorAll<HTMLElement>(screen === "title"
      ? ".menu-actions > button, .menu-utilities > button"
      : "button, input:is([type=checkbox], [type=radio]), select:not([hidden])")]
      .filter(control => !control.matches(":disabled") && control.getClientRects().length);
    const current = controls.indexOf(document.activeElement as HTMLElement);
    const active = controls[current];
    if (active instanceof HTMLSelectElement && (command.left || command.right)) {
      const next = active.selectedIndex + (command.right ? 1 : -1);
      if (next >= 0 && next < active.length) {
        active.selectedIndex = next;
        active.dispatchEvent(new Event("change"));
      }
    } else if (command.select) {
      if (active instanceof HTMLButtonElement || active instanceof HTMLInputElement) active.click();
    } else if (controls.length && (command.next || command.previous || command.left || command.right)) {
      const next = current < 0 ? 0 : (current + (command.next || command.right ? 1 : -1) + controls.length) % controls.length;
      controls[next]?.focus();
    }
  }
  function showLobbyError(message: string) {
    notice.textContent = message;
    onlineLobbyKey = "";
  }
  let paintedLobby: Lobby | null = null;
  let snowballTeamNames: Record<string, string> = {};
  let onlineVictory: {
    session: OnlineSession;
    result: NonNullable<Lobby["result"]>;
    snapshot: typeof observation;
  } | null = null;
  let onlinePlay: { session: OnlineSession; epoch: number } | null = null;
  const warmOnlineSports = new Map<SportId, Promise<void>>();
  let onlineWarmup = Promise.resolve();

  function prewarmOnlineSport(id: SportId) {
    const existing = warmOnlineSports.get(id);
    if (existing) return existing;
    const start = onlineWarmup.then(() => {
      if (!disposed) return presenter.prewarm(createCryptballSession({ sportId: id }).observe());
    });
    warmOnlineSports.set(id, start);
    onlineWarmup = start.catch(() => { warmOnlineSports.delete(id); });
    return start;
  }
  let paintedVictory: { result: NonNullable<Lobby["result"]>; lobby: Lobby; locked: boolean; reconnecting: boolean } | null = null;
  function showOnlineVictory(lobby: Lobby) {
    const current = online;
    if (!current || !onlineVictory || onlineVictory.session !== current) return;
    const { result, snapshot } = onlineVictory;
    const participantId = current.participantId;
    const winterViewer = lobby.friends && isSnowballSport(lobby.sportId) &&
      lobby.spectators?.some(viewer => viewer.id === participantId);
    const locked = winterViewer ? current.queueRequestPending : current.nextMatchRequested;
    const reconnecting = current.status !== "joined";
    const mounted = screen === "results" && paintedVictory?.result === result;
    if (mounted && paintedVictory?.lobby === lobby &&
        paintedVictory.locked === locked && paintedVictory.reconnecting === reconnecting) return;
    paintedVictory = { result, lobby, locked, reconnecting };
    const panel = renderVictoryPanel({ lobby: { ...lobby, result }, snapshot, participantId, locked, reconnecting, sittingOut: current.sittingOut, reduceMotion: prefs.reducedMotion, loadFinaleAtlas: presenter.loadSnowballFinaleAtlas }, !mounted);
    if (mounted) {
      for (const selector of [".victory-final", ".victory-live", ".victory-next-heading", ".victory-next-status", "[data-result-action=rematch]"]) {
        const oldNode = overlay.querySelector<HTMLElement>(selector);
        const newNode = panel.querySelector<HTMLElement>(selector);
        if (!oldNode || !newNode) continue;
        if (!oldNode.isEqualNode(newNode)) oldNode.replaceChildren(...newNode.childNodes);
        const disabled = newNode.getAttribute("aria-disabled");
        if (disabled === null) oldNode.removeAttribute("aria-disabled");
        else if (oldNode.getAttribute("aria-disabled") !== disabled) oldNode.setAttribute("aria-disabled", disabled);
      }
      return;
    }
    cancel();
    dismissCameraEdit(false);
    observation = snapshot;
    screen = "results";
    notice.textContent = "";
    game.dataset.menu = "setup";
    overlay.className = "victory-mode";
    overlay.setAttribute("aria-label", "Match results");
    overlay.replaceChildren(panel);
    overlay.hidden = false;
    document.querySelector<HTMLElement>("#hud")!.hidden = true;
    snowButtons.hidden = true;
    touchCues.hidden = true;
    modeHud.hidden = true;
    moves.hide();
    resize();
    renderFriendsPanel(true);
    overlay.querySelector<HTMLButtonElement>("[data-result-action=rematch]")?.focus({ preventScroll: true });
  }
  overlay.addEventListener("click", (event) => {
    if (screen !== "results" || !online || !(event.target instanceof Element)) return;
    const action = event.target.closest<HTMLButtonElement>("[data-result-action]");
    if (!action || action.getAttribute("aria-disabled") === "true") return;
    void audio.engine.unlock();
    if (action.dataset.resultAction === "leave") {
      if (friendsSession) leaveFriendsCourt();
      else title();
    } else if (online.lobby?.friends && isSnowballSport(online.lobby.sportId) &&
        online.lobby.spectators?.some(viewer => viewer.id === online?.participantId)) {
      toggleSnowballQueue();
    } else if (online.lobby?.phase === "results") {
      requestLandscape();
      online.requestNextMatch();
      showOnlineVictory(online.lobby);
    }
  }, { signal });
  function renderLobby(lobby: Lobby) {
    if (!online || screen === "online-error") return;
    if (onlineVictory?.session !== online) onlineVictory = null;
    if (onlineVictory && lobby.phase === "waiting" && lobby.epoch > onlineVictory.result.epoch)
      onlineVictory = null;
    if (lobby.result && online.finalObservation && onlineVictory?.result.epoch !== lobby.result.epoch)
      onlineVictory = { session: online, result: lobby.result, snapshot: online.finalObservation };
    sportId = lobby.sportId;
    if (isSnowballSport(sportId) && paintedLobby !== lobby) {
      const roster = sportId === "snowball-teams" ? lobby.lineup ?? lobby.result?.roster ?? lobby.seats : lobby.seats;
      if (sportId === "snowball-teams")
        snowballTeamNames = Object.fromEntries(roster.flatMap(s => s.name ? [[s.playerId, s.name]] : []));
      presenter.setAvatarColors(new Map(roster.flatMap(s => s.avatarColor ? [[s.playerId, s.avatarColor] as const] : [])));
      presenter.setAvatarSkins(new Map(roster.flatMap(s => s.skin ? [[s.playerId, s.skin] as const] : [])));
      paintedLobby = lobby;
    }
    if (performanceDiagnostics.enabled) performanceDiagnostics.setMetadata({ mode: sportId, serverBuild: lobby.build });
    shuffle = lobby.shuffle === true;
    const courtLabel = onlineSportLabel(sportId);
    canvas.setAttribute("aria-label", `${courtLabel} court`);
    if (lobby.phase === "countdown") void prewarmOnlineSport(sportId);
    if (lobby.phase === "playing") {
      if (online.hasPlayingCheckpoint && (onlinePlay?.session !== online || onlinePlay.epoch !== lobby.epoch)) {
        void beginOnlinePlay(lobby);
      }
      return;
    }
    if (lobby.phase === "results" || (lobby.phase === "countdown" && onlineVictory)) {
      if (onlineVictory) showOnlineVictory(lobby);
      return;
    }
    if (lobby.phase === "closing") return;
    const wasLobby = screen === "online-lobby";
    const active = document.activeElement;
    const focusKey = active instanceof HTMLElement && overlay.contains(active) ? active.dataset.focusKey : undefined;
    const focus = rememberFocus(overlay);
    const scroll = overlay.scrollTop;
    const winterFriends = !!friendsSession && isSnowballSport(sportId);
    const key = JSON.stringify([lobby, online.pendingAppearance, winterFriends && online.status, winterFriends && online.queueRequestPending]);
    if (key === onlineLobbyKey) return;
    onlineLobbyKey = key;
    screen = "online-lobby";
    const seat = lobby.seats.find((seat) => seat.id === online?.participantId);
    const viewer = lobby.spectators?.find(viewer => viewer.id === online?.participantId);
    const battleRoyale = sportId === "snowball";
    const snowballTeams = sportId === "snowball-teams";
    const winter = isSnowballSport(sportId);
    const appearance = winter && seat?.connected && lobby.phase === "waiting"
      ? {
          skin: online.pendingAppearance?.skin ?? seat.skin ?? "knight",
          color: seat.avatarColor ?? (snowballTeams ? lobby.teamIds[seat.team] : snowballSeatColor(Number(seat.playerId.slice(7)))),
        }
      : undefined;
    const existingLineup = overlay.querySelector<HTMLElement>(".snow-lobby-lineup");
    const existingCard = existingLineup?.querySelector<HTMLElement>(".snow-character-select");
    const retainedLineup = wasLobby && appearance && existingCard?.dataset.skin === appearance.skin &&
      existingCard.dataset.color === appearance.color ? existingLineup! : undefined;
    const teamStart = snowballTeams ? snowballTeamsStartStatus(lobby.seats) : undefined;
    const connectedSeats = lobby.seats.filter(s => s.connected).length;
    const courtReady = snowballTeams ? teamStart === "start"
      : lobby.seats.length >= (sportId === "crypt-guardian" ? 1 : 2) &&
        (friendsSession && !winter ? connectedSeats >= 2 : lobby.seats.every(s => s.ready && s.connected));
    // Friends courts have a single host; everyone else waits for them to start.
    const hostId = friendsSession ? lobby.host : undefined;
    const hostName = lobby.seats.find(s => s.id === hostId)?.name ?? "the host";
    const isHost = hostId === undefined || hostId === online.participantId;
    const canStart = lobby.phase === "waiting" && courtReady && isHost &&
      (snowballTeams ? !!seat?.connected : !friendsSession || !!seat);
    const waitingForHost = `Waiting for ${hostName} to start`;
    const matchup = battleRoyale ? "Battle Royale · 2–8 players"
      : snowballTeams ? "2v2, 3v3 or 4v4 · First to two rounds"
      : sportId === "crypt-guardian" ? "2 allies versus the guardian" : "2 versus 2";
    menu(
      winterFriends && online.sittingOut ? "Sitting out this match" : lobby.phase === "countdown"
        ? "Starting match"
        : winter ? courtReady ? canStart || !friendsSession ? "Ready to start" : waitingForHost : "Waiting for players"
        : friendsSession ? connectedSeats < 2 ? "Needs 1 more player" : canStart ? "Ready to start" : waitingForHost : "The next match",
      friendsSession
        ? `${courtLabel} · ${matchup}`
        : lobby.private
        ? `${shuffle ? "Shuffle · " : ""}${courtLabel} · Private court ${lobby.roomId} · ${matchup}`
        : `${shuffle ? "Shuffle · " : ""}${courtLabel} · Public court · ${matchup}`,
      [
        ...(!seat && friendsSession ? [[viewer?.queued ? winterFriends ? "Leave queue" : "Queued for next match" : "Play next",
          winterFriends ? toggleSnowballQueue : () => online?.playNext()] as [string, () => void]] : []),
        ...((!friendsSession || winter) && lobby.phase === "waiting" && seat
          ? [[seat.ready ? "Ready ✓" : "Ready", () => online?.ready()] as [string, () => void]] : []),
        ...(canStart
          ? [[friendsSession || snowballTeams || battleRoyale && !lobby.fillBots ? "Start match" : "Start with bots", () => online?.start()] as [string, () => void]]
          : []),
        ...(friendsSession ? [["Copy court link", () => void copyFriendsInvite(lobby)] as [string, () => void]] : []),
        ["Leave", friendsSession ? leaveFriendsCourt : title],
      ],
      `ONLINE · ${courtLabel.toUpperCase()}`,
      !wasLobby,
      retainedLineup,
    );
    overlay.className = friendsSession ? "setup-menu lobby-menu friends-waiting" : "setup-menu lobby-menu";
    if (winter) {
      overlay.classList.add("snowball-lobby");
      overlay.classList.toggle("snowball-team-lobby", snowballTeams);
      overlay.style.setProperty("--snowball-lobby-art", `url("${import.meta.env.BASE_URL}assets/crypt-menu-v2/snowball.webp")`);
      if (appearance) overlay.querySelector("h2 + p")?.after(snowballFirstAction());
    }
    const readyButton = overlay.querySelector<HTMLButtonElement>(".menu-actions button");
    if (["Ready", "Ready ✓"].includes(readyButton?.textContent ?? "")) readyButton!.dataset.focusKey = "lobby-ready";
    if (seat?.ready && readyButton?.textContent === "Ready ✓") readyButton.disabled = true;
    if (winterFriends && viewer && readyButton) {
      readyButton.dataset.focusKey = "watcher-queue";
      readyButton.setAttribute("aria-disabled", String(!viewer.connected || online.status !== "joined" || online.queueRequestPending));
    }
    const roster = document.createElement("div");
    roster.className = "lobby-roster";
    for (const team of (sportId === "crypt-guardian" || battleRoyale ? [0] : [0, 1])) {
      const column = document.createElement("div");
      const identity = TEAMS[lobby.teamIds[team]!];
      if (!battleRoyale) column.style.color = identity.color;
      const heading = document.createElement("strong");
      heading.textContent = sportId === "crypt-guardian" ? `ALLIES ${team * 2 + 1}–${team * 2 + 2}` : identity.name.toUpperCase();
      if (battleRoyale) heading.textContent = "Contestants";
      else heading.prepend(teamIcon(lobby.teamIds[team]!));
      column.append(heading);
      const seats = lobby.seats.filter((s) => s.team === team);
      const capacity = sportTeamSize(sportId);
      const rows = snowballTeams ? seats : Array.from({ length: capacity }, (_, n) =>
        battleRoyale ? seats.find(candidate => candidate.playerId === `player-${n}`) : seats[n]);
      if (snowballTeams) heading.append(` · ${seats.length}/${capacity}`);
      for (const [n, seat] of rows.entries()) {
        const row = document.createElement("p");
        if (winter && seat) {
          const uniform = SNOWBALL_UNIFORMS[seat.avatarColor ?? (snowballTeams ? lobby.teamIds[seat.team] : snowballSeatColor(n))];
          row.style.setProperty("--seat-color", uniform.color);
          row.classList.add("snow-roster-seat");
        }
        row.textContent = seat
          ? `${seat.name}${seat.id === hostId ? " (host)" : ""}${seat.connected ? (friendsSession && !winter ? "" : seat.ready ? " · Ready" : " · Not ready") : " · Reconnecting"}`
          : battleRoyale ? lobby.fillBots ? "Computer at kickoff" : "Open spot" : "Computer teammate";
        column.append(row);
      }
      roster.append(column);
    }
    overlay.insertBefore(roster, overlay.lastChild);
    if (winter) {
      const rules = document.createElement("p");
      rules.className = "fine";
      rules.textContent = battleRoyale
        ? "At time, health decides, then hits, then kickoff order."
        : lobby.phase === "countdown" ? "Three lives per player."
        : teamStart === "start" ? seat && isHost ? "Start now or wait for more players." : `${waitingForHost}.`
        : lobby.seats.some(s => !s.connected) ? "Waiting for seated players to reconnect."
        : teamStart === "ready" ? "Each player needs to choose Ready."
        : lobby.seats.length < 4 ? "Invite more players. Each side needs at least two."
        : lobby.seats.length % 2 ? "Invite one more player, then balance the teams using Side."
        : "Use Side to make both teams the same size.";
      overlay.insertBefore(rules, retainedLineup ?? roster);
      const choices = document.createElement("div");
      choices.className = "snow-lobby-choices";
      if (battleRoyale) {
        const fill = document.createElement("input");
        fill.type = "checkbox";
        fill.dataset.focusKey = "lobby-bot-fill";
        fill.checked = lobby.fillBots === true;
        fill.disabled = lobby.phase !== "waiting" || online.participantId !== lobby.botFillOwner;
        fill.onchange = () => online?.setBotFill(fill.checked);
        const label = document.createElement("label");
        label.append(fill, "Fill empty spots with bots");
        choices.append(label);
      } else if (appearance && seat) {
        choices.append(snowballSideSelect(seat.team, side => online?.selectSide(side), lobby.seats));
      }
      if (choices.childElementCount) overlay.insertBefore(choices, retainedLineup ?? roster);
      if (retainedLineup) {
        retainedLineup.querySelector(".lobby-roster")!.replaceWith(roster);
      } else if (appearance) {
        const current = online;
        const lineup = document.createElement("div");
        lineup.className = "snow-lobby-lineup";
        overlay.insertBefore(lineup, roster);
        lineup.append(characterSelect({
          ...appearance,
          onSkin(skin) {
            if (!current.selectAppearance({ skin })) return false;
            appearance.skin = prefs.skin = skin;
            save();
          },
          announce: announceSetup,
        }), roster);
      }
    }
    if (lobby.private && !friendsSession) {
      const link = new URL(location.href);
      link.searchParams.delete("snowballTrial");
      link.searchParams.delete("snowballConcealment");
      link.searchParams.delete("snowballSeed");
      link.searchParams.set("room", lobby.roomId);
      link.searchParams.set("sport", lobby.sportId);
      const copy = button("Copy invite", () => {
        void Promise.resolve().then(() => navigator.clipboard.writeText(link.href)).then(() => { copy.textContent = "Invite copied"; }).catch(() => {
          notice.textContent = `Room code: ${lobby.roomId}`;
        });
      });
      overlay.querySelector(".menu-actions")!.append(copy);
    }
    if (winterFriends) overlay.insertBefore(renderCourtWatchers(lobby, online.participantId), overlay.lastChild);
    if (wasLobby) {
      const nextFocus = focusKey && overlay.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(focusKey)}"]`);
      if (nextFocus && !nextFocus.matches(":disabled")) nextFocus.focus({ preventScroll: true });
      else {
        restoreFocus(overlay, focus);
        if ((focusKey || focus) && !overlay.contains(document.activeElement))
          overlay.querySelector<HTMLButtonElement>(".menu-actions button:not(:disabled)")?.focus({ preventScroll: true });
      }
      overlay.scrollTop = scroll;
    }
  }
  async function beginOnlinePlay(lobby: Lobby) {
    const generation = onlineJoinGeneration;
    const current = online;
    if (!current) return;
    onlinePlay = { session: current, epoch: lobby.epoch };
    snowballGuide.reset();
    onlineVictory = null;
    screen = "online-starting";
    menu("Opening the stadium", "Loading the court…", []);
    try {
      await prewarmOnlineSport(lobby.sportId);
      if (generation !== onlineJoinGeneration || disposed || online !== current ||
          current.lobby?.epoch !== lobby.epoch || current.lobby.phase !== "playing" || screen !== "online-starting") return;
      pad.reset();
      observation = online.observe();
      screen = "play";
      overlay.hidden = true;
      onlineLobbyKey = "";
      audio.resetMatch();
      observeMusic();
      void audio.engine.resume();
      if (online.suspended || lifecycle.inputSuspended || document.hidden) {
        online.suspend();
        showOnlinePause();
      } else {
        online.resume();
      }
      renderFriendsPanel();
      lifecycle.resume();
      updateHud();
    } catch (error) {
      if (generation === onlineJoinGeneration && !disposed && online === current &&
          current.lobby?.epoch === lobby.epoch && screen === "online-starting")
        onlineFailure(error instanceof Error ? error.message : "Court assets could not load. Please retry.");
    }
  }
  let playerName = "";
  let shuffle = false;
  function joinOnline(kind: "quick" | "private" | "join", code?: string) {
    if (kind !== "join") shuffle = false;
    if (sportId === "crypt-guardian" && kind !== "join") {
      onlineFailure("Crypt Guardian is a solo activity for now."); return;
    }
    if (!playerName || isSnowballSport(sportId)) {
      if (isSnowballSport(sportId)) screen = "online-name";
      const canResume = isSnowballSport(sportId) && kind !== "private" && savedCourtToken(sportId, code);
      const description = canResume
        ? "Rejoining keeps your current character. Your selection applies to a new seat."
        : "Shown above your athlete. Up to 24 characters.";
      menu("Your name", description, [
        ["Back", isSnowballSport(sportId) && kind !== "join" ? onlineChoices : title],
      ], isSnowballSport(sportId) ? onlineSportLabel(sportId).toUpperCase() : undefined);
      playerNameForm("Continue", isSnowballSport(sportId), () => { void connectOnline(kind, code); });
      return;
    }
    void connectOnline(kind, code);
  }
  async function connectOnline(kind: "quick" | "private" | "join", code?: string) {
    const generation = ++onlineJoinGeneration;
    if (online) {
      void online.leave();
      online = null;
    }
    onlineLobbyKey = "";
    screen = "online-connecting";
    menu("Finding a court", "Connecting to the stadium…", [["Cancel", title]]);
    try {
      const { createOnlineSession } = await import("./online/session");
      if (generation !== onlineJoinGeneration || disposed) return;
      const next = createOnlineSession({
        name: playerName,
        shuffle,
        sportId,
        preferredSide: sportId === "snowball-teams" ? preferredOnlineSide : undefined,
        skin: isSnowballSport(sportId) && kind !== "join" ? prefs.skin : undefined,
        discoveredSnowballAppearance: kind === "join" ? { skin: prefs.skin } : undefined,

        onPerformance: performanceDiagnostics.enabled
          ? event => performanceDiagnostics.onlineEvent(event, `online:${generation}`) : undefined,
        onTeamError: (message) => {
          if (generation === onlineJoinGeneration) showLobbyError(message);
        },
        onLobby: (value) => {
          if (generation === onlineJoinGeneration) renderLobby(value);
        },
        onStatus: (status) => {
          if (generation !== onlineJoinGeneration) return;
          if (status !== "joined") dismissCameraEdit();
          if (status === "reconnecting")
            notice.textContent = reconnectingDescription();
          else if (status === "joined") notice.textContent = "";
        },
        onCourtLeave: (code) => {
          if (generation !== onlineJoinGeneration) return;
          if (code === REMATCH_EXPIRED) {
            title();
            notice.textContent = "The replay window ended. You can join another match.";
          } else if (screen !== "online-error") {
            onlineFailure("Match interrupted. Please join again or play Solo.");
          }
        },
        onError: (message) => {
          if (generation === onlineJoinGeneration) onlineFailure(message);
        },
      });
      online = next;
      session = next;
      if (document.hidden || lifecycle.inputSuspended) next.suspend();
      await next.connect(kind, code);
      if (generation !== onlineJoinGeneration) {
        await next.leave();
        return;
      }
      if (next.lobby) renderLobby(next.lobby);
      lifecycle.resume();
      await audio.engine.unlock();
    } catch (error) {
      if (generation === onlineJoinGeneration)
        onlineFailure(
          error instanceof Error
            ? error.message
            : "The server is unavailable. You can still play Solo.",
          () => void connectOnline(kind, code),
        );
    }
  }
  function moveSlots(raw: Observation, confirmed: Observation | null) {
    const winter = isSnowballSport(raw.sportId);
    const player = raw.players.find(p => p.id === raw.controlledId);
    if (!player) return [];
    const crossing = player.traverse?.id ?? crossingCue?.id;
    const context: MoveContext = {
      device: controlDevice(), leftHanded: prefs.leftHanded, moving, confirmed,
      canSwitch: !winter && eligibleTouchTeammates(raw, online?.controllerOwners, online?.participantId).length > 0,
      crossing: crossing ? snowballTraversalAction(crossing, observedSnowballMap(raw)) : undefined,
      fakeReady: winter && snowInput.canFake(raw, confirmed, hasLocalInput(), !!online?.inputNeutralPending),
      recovering: winter && snowInput.recovering(raw),
      rearm: winter && snowInput.primaryRearmPending,
    };
    return winter ? snowballMoves(raw, context) : courtMoves(raw, context);
  }
  function updateMoves(snow: ReturnType<typeof updateSnowballHud>, covered: boolean) {
    // Use the same instantaneous input sample as the release cue. Interpolated
    // poses and the spectator buffer can lag behind the playable tick.
    const state = snow?.raw ?? observation;
    const winter = isSnowballSport(state.sportId);
    // Reserve the same space across neutral input, knockdowns and round breaks.
    const layout = !online?.spectator && !(winter && touchMode);
    if (game.hasAttribute("data-moves") !== layout) {
      game.toggleAttribute("data-moves", layout);
      hudGeometry = undefined;
    }
    const show = layout && !covered && hasLocalInput() && state.phase === "play" && !online?.inputNeutralPending &&
      (!winter || snow?.confirmed && snowballInputState(state).live && snowballInputState(snow.confirmed).live) &&
      (!state.dodge || (state.dodge.subphase === "live" || state.dodge.subphase === "sudden-death") &&
        state.dodge.athletes[state.controlledId]?.lives > 0) &&
      state.guardian?.athletes[state.controlledId]?.status !== "out";
    const hidden = moves.element.hidden;
    if (show) moves.update(moveSlots(state, snow?.confirmed ?? state), controlDevice());
    else if (!hidden) moves.hide();
    if (hidden !== moves.element.hidden) hudGeometry = undefined;
  }
  function addPauseDetails() {
    if (!online?.spectator) {
      const slots = moveSlots(observation, null);
      if (slots.length) overlay.append(moveGuide(slots, controlDevice(), prefs.leftHanded));
    }
    if (roster.hidden || !rosterCards.some(card => card.textContent)) return;
    const details = document.createElement("details");
    details.className = "pause-roster";
    const summary = document.createElement("summary");
    summary.textContent = "Match roster";
    const list = document.createElement("ul");
    for (const card of rosterCards) {
      const entry = document.createElement("li");
      entry.textContent = card.getAttribute("aria-label") ?? card.textContent;
      list.append(entry);
    }
    details.append(summary, list);
    overlay.append(details);
  }
  function navigateSnowballPause() {
    if (screen !== "pause" || !availableCamera() || !orientationGate.hidden ||
        !overlay.querySelector("#snowball-camera")) return;
    const command = pad.sampleMenu(!!cameraEdit && document.activeElement instanceof HTMLInputElement);
    if (!command) return;
    if (cameraEdit) {
      if (command.back) { dismissCameraEdit(); return; }
      const controls = cameraEdit.panel.controls;
      const current = controls.findIndex(control => control === document.activeElement);
      const active = controls[current];
      if (command.next || command.previous) {
        const next = current < 0 ? 0 : (current + (command.next ? 1 : -1) + controls.length) % controls.length;
        controls[next]?.focus();
      } else if (active instanceof HTMLInputElement && (command.left || command.right)) {
        if (command.left) active.stepDown();
        else active.stepUp();
        active.dispatchEvent(new Event("input"));
      } else if (command.select && active instanceof HTMLButtonElement) active.click();
      return;
    }
    if (command.back) { resume(); return; }
    const buttons = [...overlay.querySelectorAll<HTMLButtonElement>(".menu-actions > button:not([hidden]):not(:disabled)")];
    const current = buttons.findIndex(button => button === document.activeElement);
    if (command.select) buttons[current]?.click();
    else if (buttons.length && (command.next || command.previous || command.left || command.right)) {
      const next = current < 0 ? 0 : (current + (command.next || command.right ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next]?.focus();
    }
  }

  function editCamera() {
    if (!availableCamera() || trialActive() || cameraEdit || !orientationGate.hidden || online && online.status !== "joined") return;
    cameraCutPending = undefined;
    const selected = prefs.snowballCamera;
    const opening = selected === "Custom" ? prefs.snowballCustomCamera! :
      { ...snowballPresetValues[selected], source: selected };
    const panel = snowballCameraEditor(opening, (setting, value) => {
      if (!cameraEdit || value === cameraEdit.draft[setting]) return;
      cameraEdit.draft = { ...cameraEdit.draft, [setting]: value };
      cameraEdit.reset = false;
      const { draft, opening } = cameraEdit;
      if (draft.tilt === opening.tilt && draft.rotation === opening.rotation && draft.zoom === opening.zoom)
        cameraEdit.draft = opening;
    }, [
      button("Done", commitCameraEdit, true),
      button("Cancel", () => dismissCameraEdit()),
      button("Reset", () => {
        if (!cameraEdit) return;
        const { source } = cameraEdit.opening;
        cameraEdit.draft = { ...snowballPresetValues[source], source };
        cameraEdit.reset = true;
        cameraEdit.panel.show(cameraEdit.draft);
      }),
    ]);
    cameraEdit = { panel, opening, draft: opening, reset: false };
    overlay.classList.add("editing-snowball-camera");
    overlay.setAttribute("aria-labelledby", "snowball-camera-editor-title");
    overlay.append(panel.element);
    hudGeometry = undefined;
    panel.controls[0]?.focus({ preventScroll: true });
  }

  function commitCameraEdit() {
    if (!cameraEdit) return;
    const { opening, draft, reset } = cameraEdit;
    if (reset && prefs.snowballCamera === "Custom") {
      prefs.snowballCamera = draft.source;
      prefs.snowballCustomCamera = undefined;
      save();
    } else if (draft.tilt !== opening.tilt || draft.rotation !== opening.rotation || draft.zoom !== opening.zoom) {
      prefs.snowballCamera = "Custom";
      prefs.snowballCustomCamera = draft;
      save();
    }
    dismissCameraEdit();
    updateCameraControl();
  }

  function dismissCameraEdit(restoreFocus = true) {
    if (!cameraEdit) return;
    cameraEdit.panel.element.remove();
    cameraEdit = undefined;
    overlay.classList.remove("editing-snowball-camera");
    overlay.removeAttribute("aria-labelledby");
    hudGeometry = undefined;
    if (restoreFocus) {
      const target = availableCamera() ? "#adjust-snowball-camera" : ".menu-actions button";
      overlay.querySelector<HTMLButtonElement>(target)?.focus({ preventScroll: true });
    }
  }

  function addCameraControl(local = false) {
    const actions = overlay.querySelector(".menu-actions");
    if (local) {
      const trial = button("", cycleTrialCamera);
      trial.id = "trial-camera";
      actions?.append(trial);
      updateCameraControl();
    }
    if (!isSnowballSport(sportId)) return;
    const control = button("", cycleCamera);
    control.id = "snowball-camera";
    control.setAttribute("aria-keyshortcuts", "V");
    const adjust = button("Adjust camera", editCamera);
    adjust.id = "adjust-snowball-camera";
    actions?.append(adjust, control);
    updateCameraControl();
  }

  function showOnlinePause() {
    screen = "pause";
    menu(
      online?.spectator ? "Watching paused" : sportId === "snowball-teams" ? "Play paused" : "Computer covering",
      online?.spectator ? "The online match continues while your view is paused." : pauseDescription(),
      [
        ["Return to play", resume],
        ...(isSnowballSport(sportId) ? [["How to play", help] as [string, () => void]] : []),
        ["Settings", () => settings("pause")],
        [friendsSession ? "Leave court" : "Leave match", friendsSession ? leaveFriendsCourt : title],
      ],
    );
    if (sportId === "snowball-teams" && !online?.spectator)
      overlay.querySelector(".menu-actions")?.before(snowballCameraOption("snowballTeamFollow", true));
    addCameraControl();
    addPauseDetails();
  }
  function guardianPracticeSetup() {
    screen = "practice-setup";
    menu("Guardian practice", "Unscored training · choose a weapon family and learn its warnings. Retry keeps the seed.", [["Begin practice", () => start("practice")], ["Back", title]]);
    const label=document.createElement("label"); label.textContent="Weapon family ";
    const select=document.createElement("select"); select.setAttribute("aria-label","Practice weapon family");
    for(const [value,text] of [["","Seeded guardian"],["cannon","Ossuary Cannon"],["hook","Grave Hook"],["maul","Tomb Maul"]]){const option=document.createElement("option");option.value=value!;option.textContent=text!;select.append(option);}
    select.value=guardianPractice.weapon??"";select.addEventListener("change",()=>{guardianPractice.weapon=select.value?select.value as "cannon"|"hook"|"maul":undefined;},{signal});label.append(select);
    const immortalLabel=document.createElement("label"),immortal=document.createElement("input");immortal.type="checkbox";immortal.checked=!!guardianPractice.immortal;immortal.addEventListener("change",()=>{guardianPractice.immortal=immortal.checked;},{signal});immortalLabel.append(immortal," Immortal athletes (practice only)");
    overlay.insertBefore(label,overlay.querySelector(".menu-actions"));overlay.insertBefore(immortalLabel,overlay.querySelector(".menu-actions"));
  }
  let matchSnowballSkin = prefs.skin;
  async function start(mode: "match" | "practice", newGuardian = false) {
    pad.reset();
    snowballGuide.reset();
    requestLandscape();
    onlineJoinGeneration++;
    if (online) {
      void online.leave();
      online = null;
    }
    if (newGuardian) guardianSeed = (guardianSeed + 0x9e3779b9) >>> 0;
    const choice = snowballTrial && isSnowballSport(sportId) ? snowballTrialChoice : "yard";
    const trialMap = choice === "frostwood" ? getFrostwoodMap(selectedFrostwoodSeed())
      : choice === "yard" ? undefined : getLocalSnowballTrialMap(choice);
    const concealment = isHighlandMap(trialMap?.identity.id) ||
      (trialMap?.identity.id === "lantern-lodge" && concealmentTrial);
    session = createCryptballSession({
      mode, sportId, teamIds: localTeams(), seed: guardianSeed,
      ...(sportId === "snowball-teams" && { snowballTeam: snowballSide }),
      ...(mode === "practice" && sportId === "crypt-guardian" && { guardianPractice }),
      ...(trialMap && { snowballMap: trialMap }),
      ...(concealment && { snowballConcealment: true }),
    });
    canvas.setAttribute("aria-label", `${sport().label} court`);
    practicePrompt =
      sportId === "rift-volley"
        ? "Move under the ball. K sets high; hold J and release to attack."
        : sportId === "cryptkick"
          ? "Move to the ball to dribble. Hold J, then release to kick."
          : sportId === "cryptcheck"
            ? "Push to skate; release movement to coast. Move opposite to brake. K passes; tap J for a wrist shot, hold and release for a slapshot."
            : "Move close to the orb. Hold J, then release to strike.";
    observation = session.observe();
    if (isSnowballSport(sportId)) {
      presenter.setAvatarColors(new Map());
      matchSnowballSkin = prefs.skin;
      presenter.setAvatarSkins(new Map([[observation.controlledId, matchSnowballSkin]]));
    }
    if (observation.guardian) guardianSeed = observation.guardian.descriptor.seed;
    pendingEvents = [];
    resetInputs();
    touch.consume(performance.now());
    cameraOrigin = undefined;
    screen = "starting";
    startingReady = false;
    court.beginWarmup();
    menu(mode === "practice" && isSnowballSport(sportId) ? "Opening practice" : "Get ready",
      highlandMapLabel(observation.snowballMap) ??
        (observation.snowballConcealment ? `${CONCEALMENT_LABEL} · Lantern Lodge` : "Opening the stadium…"), []);
    localMusicMatch++;
    audio.resetMatch();
    observeMusic();
    try { await presenter.prewarm(observation); }
    catch (error) { if (!disposed && screen === "starting") { screen = "load-error"; menu("Artwork could not load", String(error), [["Try again", () => start(mode)], ["Title", title]]); } return; }
    if (disposed || screen !== "starting") return;
    await audio.engine.unlock();
    if (disposed || screen !== "starting") return;
    await audio.engine.resume();
    if (disposed || screen !== "starting") return;
    // Let first-use audio and GPU compilation settle before starting the clock.
    // Six consecutive display frames below 50ms avoid treating warmup as game debt.
    startingReady = true;
  }
  function pause() {
    if (screen !== "play") return;
    if (online) {
      cancel();
      online.suspend();
      showOnlinePause();
      return;
    }
    screen = "pause";
    releaseTrialMouse();
    lifecycle.pause();
    audio.engine.pause();
    const mapLabel = highlandMapLabel(observation.snowballMap);
    const viewer = mapLabel ? snowballConcealmentViewer(observation) : undefined;
    const description = mapLabel ? viewer ? `${mapLabel} · ${timberPassArea(viewer.y)}` : mapLabel
      : observation.snowballConcealment ? CONCEALMENT_LABEL : "Your match is paused.";
    menu("Time out", description, [
      ["Resume", resume],
      [
        "Restart match",
        () =>
          menu("Restart this match?", "The current score will be discarded.", [
            ["Restart", () => start(observation.mode)],
            ["Keep playing", resume],
          ]),
      ],
      ["How to play", help],
      ["Settings", () => settings("pause")],
      ["Title", title],
    ]);
    if (sportId === "snowball-teams" && !mapLabel)
      overlay.querySelector(".menu-actions")?.before(snowballCameraOption("snowballTeamFollow", true));
    addCameraControl(true);
    addPauseDetails();
  }
  function resume() {
    dismissCameraEdit(false);
    requestLandscape();
    if (touchPhone && phonePortrait.matches && !portraitAccepted) { syncOrientation(); return; }
    pad.reset();
    online?.resume();
    screen = "play";
    overlay.hidden = true;
    edges = {};
    void audio.engine.resume();
    lifecycle.resume();
    canvas.focus();
    captureTrialMouse();
  }
  function snowballFirstAction() {
    const tip = document.createElement("p");
    tip.className = "snow-first-action";
    const half = prefs.leftHanded ? "left" : "right";
    tip.textContent = touchMode ? `Drag on the ${half} half to aim. Tap there to throw.`
      : usingSnowballPad ? "Aim with the right stick. Tap RT to throw."
      : "Aim with the mouse, then click to throw. On keys, face your target and tap J.";
    return tip;
  }
  function fillSnowballHelp(content: HTMLElement) {
    const moveHalf = prefs.leftHanded ? "right" : "left";
    const actionHalf = prefs.leftHanded ? "left" : "right";
    const trial = trialActive();
    const [move, primary, pack, duck, dive, slideJump, fake, pauseKey] = touchMode
      ? [`Drag on the ${moveHalf} half to run. Push the movement stick to its outer edge to sprint. ${trial ? "Use the turn buttons to aim." : `Drag on the ${actionHalf} half to aim.`}`,
        `Tap the ${actionHalf} half`, "tap there", "Hold Duck", "Tap Dive", "Tap Slide or Jump",
        "Tap Fake with a second thumb", "Tap the score to pause."]
      : usingSnowballPad
        ? [`Run with the left stick and ${trial ? "turn" : "aim"} with the right stick. Press and hold the left stick (L3) to sprint.`, "Tap A or RT", "press A, RT or X",
          "Hold LB", "Press RB to dive", "Press LT to slide or B to jump", "Press Y",
          availableCamera() ? "Press Start to pause. Use the D-pad and A in the pause menu." : "Select the score or press Escape to pause."]
        : [`Run with WASD or the arrow keys. Hold either Shift to sprint in any direction. ${trial ? "Turn with the mouse or Z/X. Press H to face the center." : "Aim with the mouse or face your target using movement keys."}`,
          "Left-click or tap J", "left-click or press J or E", "Hold C",
          "Right-click or press Space to dive (L and I also work). In Firefox, use Space while holding Shift", "Press R or K to slide, and Q or U to jump", "Press F",
          "Click the score or press Escape to pause."];
    const match = sportId === "snowball"
      ? "Battle Royale starts with 2–8 players. The last survivor wins. At 90 seconds, survivors rank by lives, then hits, then starting order."
      : "In Teams, you can cross midfield. Rounds last 90 seconds. Win two rounds to take the match.";
    const sections = [
      ["Essentials", [
        move,
        "Charging, throwing and ducking slow you down. Stop to pack. Keep sprint held through a move to speed back up as you steer out of the landing.",
        `${primary} to throw. Hold and release to throw faster and farther.`,
        `When empty, stop and ${pack} to pack. Stay still, then press again to throw.`,
        pauseKey,
        trial ? "Select View in the pause menu or press G during play to cycle camera views."
          : "In 3D, select Camera in the pause menu or press V to change the angle.",
      ]],
      ["Moving throws", [
        `${dive}. ${slideJump}. The three moves share a cooldown.`,
        "Hold a throw, start a move, then release early. You can also tap during the move. The upper bar shows time left to release. Aim where the shot will go from the release marker. Miss the window and you keep the ball.",
        "Dive for a quick burst or slide for more time to aim. Both throw low and short. Release on APEX during a jump to clear more low cover. Ducking behind it still works.",
        "A tap has normal speed. Moving throws stop charging just below the blue snap mark. Stand to throw at full power.",
      ]],
      ["Dodging by height", [
        `${duck} to let a high jump throw pass overhead. The low part of a dive or slide also works. A descending ball can still hit.`,
        "Charge upright, then hold Duck to keep that power and release low. Charging pauses while you duck.",
        "Time your jump so a low throw passes under your boots near the peak.",
        "Throw standing to hit a ducking or jumping rival in the open. Throw low against a crouch, or high against a jumper.",
      ]],
      ["Tricks", [
        `${fake} while charging upright to fake a throw. Let go, wait for recovery, then press again. You keep the ball.`,
        "Release upright at the blue halfway mark for a snap throw with an icy trail. Damage stays the same.",
        `${duck} behind the mound or hurdle to block high shots from that side. Throw from a crouch for a short, low shot.`,
        "Run straight at the golden marks to vault the mound or hurdle. Approach the climbing platform by its golden steps.",
        "Use the same button when Vault or Climb appears. You keep your packed ball through the crossing. Wait for your feet to settle before throwing. You can still get hit.",
      ]],
      ["Rules", [
        match,
        "Start with three lives. A hit costs one life. While you flash for two seconds, you can absorb hits without losing another life.",
      ]],
    ] as const;
    content.replaceChildren(...sections.map(([title, lines]) => {
      const section = document.createElement("section");
      const heading = document.createElement("h3");
      heading.textContent = title;
      const list = document.createElement("ul");
      for (const line of lines) {
        const item = document.createElement("li");
        item.textContent = line;
        list.append(item);
      }
      section.append(heading, list);
      return section;
    }));
  }
  function help() {
    screen = "help";
    const winter = isSnowballSport(sportId);
    const aiming = trialActive()
      ? touchMode ? " Use the turn buttons to aim." : ". Turn with the mouse or Z/X. Press H to face the center."
      : touchMode ? " Teammate rings appear when switching is available." : ". Aim with the mouse or your last movement direction.";
    menu(
      "How to play",
      winter
        ? onlineSportLabel(sportId)
        : `${sport().description} ${sport().rules.join(". ")}. ${sport().scoring} ${controlsText()}${aiming}${touchMode ? " Movement and action regions can be swapped in Settings." : " Hold the primary action to charge, then release."}${sportId === "cryptcheck" ? " Release movement to coast; move against your glide to brake before reversing. Aim turns your stick independently of your glide." : ""}`,
      [
        [
          "Back",
          () => {
            screen = "play";
            pause();
          },
        ],
      ],
    );
    if (winter) {
      overlay.classList.add("snow-help-menu");
      const content = document.createElement("div");
      content.className = "snow-help";
      content.tabIndex = 0;
      content.setAttribute("role", "region");
      content.setAttribute("aria-label", "Snowball controls and rules");
      fillSnowballHelp(content);
      overlay.querySelector(".menu-actions")?.before(content);
    }
  }
  function credits() {
    screen = "credits";
    menu(
      "Made for the crypt",
      "Original armored athletes, crypt court, interface and synthesized score. Six mascot teams share one arena.",
      [["Back", title]],
    );
    const p = document.createElement("p");
    p.className = "fine";
    p.textContent =
      "This build uses generated fantasy artwork with cleaned runtime animation sheets. See the asset manifest and LICENSES.txt for provenance.";
    overlay.append(p);
  }
  function snowballCameraOption(preference: "snowballOverview" | "snowballTeamFollow", portraitShortcut = false) {
    const label = document.createElement("label");
    label.className = portraitShortcut ? "snow-camera-option snow-camera-shortcut" : "snow-camera-option";
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.checked = prefs[preference];
    toggle.addEventListener("change", () => {
      prefs[preference] = toggle.checked;
      save();
      resize();
    }, { signal });
    label.append(preference === "snowballOverview" ? "Battle Royale: always show the whole yard" :
      "Teams: follow my player in portrait", toggle);
    return label;
  }
  function settings(from: string) {
    returnScreen = from;
    screen = "settings";
    menu("Settings", "Tune the stadium to suit you.", [
      [
        "Back",
        () => {
          if (returnScreen === "title") title();
          else {
            screen = "play";
            pause();
          }
        },
      ],
    ]);
    const form = document.createElement("div");
    form.className = "settings";
    overlay.classList.add("settings-menu");
    const rendererLabel = document.createElement("label");
    rendererLabel.textContent = "Court view";
    const rendererSelect = document.createElement("select");
    const rendererOptions = { auto: "Auto", classic: "Classic 2D", three: "3D" };
    for (const value of ["auto", "classic", "three"] as const) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = rendererOptions[value];
      rendererSelect.append(option);
    }
    rendererSelect.value = prefs.renderer;
    rendererSelect.addEventListener("change", () => {
      prefs.renderer = courtPreference(rendererSelect.value);
      save();
      syncCourt();
      renderCourt(lastCourtFrame && { ...lastCourtFrame, events: [] });
    }, { signal });
    rendererLabel.append(rendererSelect);
    const rendererDetail = document.createElement("div");
    const rendererDetailMessage = document.createElement("span");
    rendererDetailMessage.setAttribute("role", "status");
    const settingsRetry = document.createElement("button");
    settingsRetry.type = "button";
    settingsRetry.textContent = "Retry 3D";
    settingsRetry.addEventListener("click", () => {
      rendererSelect.focus();
      court.retry();
    }, { signal });
    settingsRendererStatus = () => {
      const message = rendererFallbackMessage();
      const override = rendererOverride === "auto" ? "" : `This link selects ${rendererOptions[rendererOverride]}.`;
      const preparing = rendererStatus === "loading" ? "Preparing 3D…" : "";
      rendererDetailMessage.textContent = [override, message, preparing].filter(Boolean).join(" ");
      settingsRetry.hidden = !message;
      rendererDetail.hidden = !override && !message && !preparing;
    };
    rendererDetail.append(rendererDetailMessage, settingsRetry);
    settingsRendererStatus();
    form.append(rendererLabel, rendererDetail);
    const handed = document.createElement("button");
    handed.textContent = prefs.leftHanded ? "Movement: right half" : "Movement: left half";
    handed.addEventListener("click", () => {
      prefs.leftHanded = !prefs.leftHanded;
      save();
      handed.textContent = prefs.leftHanded ? "Movement: right half" : "Movement: left half";
      refreshControls();
    }, { signal });
    const sound = document.createElement("button");
    sound.textContent = muted ? "Unmute sound" : "Mute sound";
    sound.addEventListener("click", () => { muted = !muted; audio.engine.setMuted(muted); void audio.engine.unlock(); sound.textContent = muted ? "Unmute sound" : "Mute sound"; }, { signal });
    const guide = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "Controls";
    const winter = isSnowballSport(sportId);
    const instructions = document.createElement(winter ? "div" : "p");
    if (winter) instructions.className = "snow-help";
    const refreshControls = () => {
      if (winter) fillSnowballHelp(instructions);
      else instructions.textContent = controlsText();
    };
    guide.addEventListener("toggle", refreshControls, { signal });
    guide.append(summary, instructions);
    form.append(handed, sound, guide, snowballCameraOption("snowballOverview"), snowballCameraOption("snowballTeamFollow"));
    for (const key of ["music", "effects"] as const) {
      const label = document.createElement("label");
      label.textContent = key === "music" ? "Music" : "Effects";
      const input = document.createElement("input");
      input.type = "range";
      input.min = "0";
      input.max = "1";
      input.step = ".05";
      input.value = String(prefs[key]);
      input.setAttribute("aria-label", label.textContent);
      input.addEventListener(
        "input",
        () => {
          prefs[key] = Number(input.value);
          audio.volumes(prefs.music, prefs.effects);
          save();
        },
        { signal },
      );
      label.append(input);
      form.append(label);
    }
    const label = document.createElement("label");
    label.textContent = "Reduced motion";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = prefs.reducedMotion;
    input.addEventListener(
      "change",
      () => {
        prefs.reducedMotion = input.checked;
        save();
      },
      { signal },
    );
    label.append(input);
    form.append(label);
    overlay.insertBefore(form, overlay.lastChild);
  }
  const writeText = (node: Element, text: string) => {
    if (node.textContent !== text) node.textContent = text;
  };
  function showsSnowballLocal(state: typeof observation) {
    return isSnowballSport(state.sportId) && screen === "play" && overlay.hidden && orientationGate.hidden &&
      !lifecycle.inputSuspended && (!online || online.hasLocalControl) &&
      state.players.some(player => player.id === state.controlledId) &&
      (state.snowball?.athletes[state.controlledId]?.health ?? state.dodge?.athletes[state.controlledId]?.lives ?? 0) > 0;
  }
  function updateOpeningGuide(state: typeof observation, showSnowballLocal: boolean) {
    const show = screen === "play" && overlay.hidden && orientationGate.hidden;
    const remaining = show ? online?.openingTicksRemaining ?? 0 : 0;
    const winter = isSnowballSport(state.sportId);
    const mine = remaining && (winter ? showSnowballLocal : !online?.spectator)
      ? state.players.find(player => player.id === state.controlledId) : undefined;
    const club = mine && TEAMS[state.teamIds[mine.team]];
    const identity = club ? { label: `You · ${club.name}`, color: club.color } : undefined;
    const wasOpening = game.dataset.opening === "true";
    openingGuide.update(remaining, state.sportId, controlDevice(), prefs.leftHanded, identity);
    if (wasOpening !== (remaining > 0)) hudGeometry = undefined;
  }
  function positionOpeningGuide(state: typeof observation) {
    if (!openingGuide.hasPlayerGuide || !viewport) return;
    const player = state.players.find(player => player.id === state.controlledId);
    if (!player) return;
    const point = screenCourt(player.x / 256, player.y / 256, state);
    const { canvas: bounds, game: gameBounds } = geometry();
    openingGuide.position({
      x: bounds.left + (point.x - stage.camera.x) * viewport.scale,
      y: bounds.top + (point.y - stage.camera.y) * viewport.scale,
      scale: viewport.scale,
    }, gameBounds);
  }
  function hasLocalInput() {
    return screen === "play" && overlay.hidden && orientationGate.hidden &&
      !lifecycle.inputSuspended && !lifecycle.paused &&
      (!online || online.hasLocalControl && !online.openingTicksRemaining);
  }
  function snowFakeAuthority() {
    return online ? online.inputAuthority() : observation;
  }
  function requestSnowballFake() {
    if (!hasLocalInput()) return;
    snowInput.requestFake(online?.rawObserve() ?? observation, snowFakeAuthority(), true, !!online?.inputNeutralPending);
  }
  function updateSnowballHud(state: typeof observation, showLocal: boolean, events: readonly CryptballEvent[]) {
    // Use confirmed possession for the lesson even when the court is rendering a predicted pose.
    const authority = showLocal && !lifecycle.paused && !online?.openingTicksRemaining && !online?.inputNeutralPending
      ? online ? online.inputAuthority() : observation : null;
    const guide = snowballGuide.update(authority, events);
    if (isSnowballSport(state.sportId) && screen === "play") {
      const mine = state.snowball?.athletes[state.controlledId];
      const observed = snowballInputState(observation);
      const raw = online && (observed.player?.slideTicks || observed.player?.slideRecovery)
        ? online.rawObserve() : observation;
      const device = controlDevice();
      const tap = device === "touch" ? prefs.leftHanded ? "TAP LEFT" : "TAP RIGHT" :
        device === "gamepad" ? "TAP RT" : snowballMouse ? "CLICK" : "TAP J";
      const predicted = raw === observation ? observed : snowballInputState(raw);
      let action = authority && predicted.live && snowballInputState(authority).live
        ? snowballTravelHint(raw, authority, tap, snowInput.primaryRearmPending) ??
          modeStatus(predicted.player?.traverse || predicted.player?.slideRecovery ? raw : authority,
            device, snowInput.recovering(raw), guide, { leftHanded: prefs.leftHanded, mouse: snowballMouse })
        : "";
      if (authority && snowSprintHeld && snowballSprinting(raw))
        action = action ? `SPRINTING · ${action}` : "SPRINTING";
      const summary = state.sportId === "snowball-teams"
        ? action || `ROUND ${state.dodge?.round ?? 1} · FIRST TO TWO`
        : !mine ? online?.sittingOut ? "Sitting out this match" : "Watching"
        : !mine.health ? "0/3 HP · Out · spectating"
        : action ? `${mine.health}/3 HP · ${action}` : `${mine.health}/3 HP`;
      const mapLabel = highlandMapLabel(state.snowballMap);
      const viewer = mapLabel ? snowballConcealmentViewer(state) : undefined;
      const district = viewer && timberPassArea(viewer.y);
      const label = state.snowballMap?.id === "frostwood"
        ? [mapLabel, district].filter(Boolean).join(" · ")
        : district || mapLabel || (state.snowballConcealment ? CONCEALMENT_LABEL : "");
      const trialSummary = label ? `${label} · ${summary}` : summary;
      if ((mapLabel || crossingCue || predicted.player?.slideTicks || predicted.player?.slideRecovery) &&
          modeSummary.textContent !== trialSummary) hudGeometry = undefined;
      writeText(modeSummary, trialSummary);
      // Use the same input tick for the release guide and the text prompt.
      // The interpolated body can trail prediction by a frame.
      if (showLocal) return { raw, confirmed: authority };
    }
  }
  function drawSnowStatus(state: typeof observation, snow: ReturnType<typeof updateSnowballHud>) {
    if (trialActive(state)) {
      localSnowStatus.hidden = true;
      return;
    }
    const authority = snow?.confirmed;
    const player = authority && state.players.find(p => p.id === state.controlledId);
    const crossing = player && crossingCue;
    if (crossing && player) {
      const { canvas: bounds, game: rect, exclusions } = geometry();
      const action = snowballTraversalAction(crossing.id, observedSnowballMap(state));
      const title = action === "vault" ? "Vault" : "Climb";
      const binding = snowballMouse && !usingSnowballPad ? "Right-click" : snowBindings[controlDevice()].dive;
      const hint = touchMode ? `Tap ${title}` : `${binding} · ${title}`;
      const foot = screenCourt(player.x / 256, player.y / 256, state);
      const point = stage.camera.project(foot.x, foot.y);
      const x = bounds.left + point.x / stage.width * bounds.width;
      const y = bounds.top + point.y / stage.height * bounds.height;
      const half = snowballMouse && !touchMode && !usingSnowballPad ? 70 : touchMode || usingSnowballPad ? 42 : 50;
      const scale = bounds.width / stage.width;
      const clear = (cx: number, cy: number) =>
        cx - half >= rect.left + viewportInsets.left + 4 && cx + half <= rect.right - viewportInsets.right - 4 &&
        cy >= rect.top + viewportInsets.top && cy + 24 <= rect.bottom - viewportInsets.bottom &&
        !exclusions.some(box => cx + half > box.left && cx - half < box.right && cy + 24 > box.top && cy < box.bottom) &&
        !state.players.some(other => {
          if (other === player) return false;
          const next = screenCourt(other.x / 256, other.y / 256, state);
          const feet = y + (next.y - foot.y) * scale;
          return Math.abs(cx - x - (next.x - foot.x) * scale) < half + 12 * scale &&
            cy < feet + 6 * scale && cy + 24 > feet - 38 * scale;
        });
      const below = crossing.endY > crossing.startY ? Math.max(22, 20 * bounds.height / stage.height) : 12;
      const gap = half + 30 * scale;
      const position = [[x + gap, y - 16], [x - gap, y - 16], [x, y + below]]
        .find(([cx, cy]) => clear(cx, cy));
      localSnowStatus.hidden = !position;
      if (position) {
        localSnowStatus.style.left = `${position[0] - rect.left}px`;
        localSnowStatus.style.top = `${position[1] - rect.top}px`;
        writeText(localSnowStatus, hint);
      }
      return;
    }
    const label = authority && player && !player.slideTicks && !player.slideRecovery
      ? snowballLocalStatus(authority, snowInput.recovering(snow.raw)) : "";
    localSnowStatus.hidden = !player || (label !== "Blocked" && label !== "Low shot");
    if (!player || localSnowStatus.hidden) return;
    const { canvas: bounds, game: rect, exclusions } = geometry();
    const foot = screenCourt(player.x / 256, player.y / 256, state);
    // Keep the label clear of the health pips and the short aim arrow.
    const down = player.heading > 25 && player.heading < 103 && label !== "Blocked";
    const point = stage.camera.project(foot.x, foot.y + (down ? 37 : 15));
    const x = bounds.left + point.x / stage.width * bounds.width;
    const y = bounds.top + point.y / stage.height * bounds.height;
    const scale = bounds.width / stage.width;
    // Leave room for sprites and the HUD when a cover or stance cue won't fit.
    const crowded = state.players.some(other => {
      if (other === player) return false;
      const next = screenCourt(other.x / 256, other.y / 256, state);
      const gap = (next.y - foot.y - (down ? 37 : 15)) * scale;
      return Math.abs(next.x - foot.x) * scale < 28 + 10 * scale && gap > 0 && gap < 22 + 36 * scale;
    });
    if (crowded || x < rect.left + 30 || x > rect.right - 30 || y > rect.bottom - 24 ||
        exclusions.some(box => x + 30 > box.left && x - 30 < box.right && y + 22 > box.top && y < box.bottom)) {
      localSnowStatus.hidden = true;
      return;
    }
    localSnowStatus.style.left = `${x - rect.left}px`;
    localSnowStatus.style.top = `${y - rect.top}px`;
    writeText(localSnowStatus, label);
  }
  function updateHud(state = presentationView(observation)) {
    const snowControls = isSnowballSport(state.sportId) && touchMode && screen === "play" && !online?.spectator &&
      (state.snowball?.athletes[state.controlledId]?.health ?? state.dodge?.athletes[state.controlledId]?.lives ?? 0) > 0;
    const snowControlState = snowControls ? online?.rawObserve() ?? state : state;
    const showFake = snowControls && hasLocalInput() &&
      snowInput.canFake(snowControlState, snowFakeAuthority(), true, !!online?.inputNeutralPending);
    if (snowButtons.hidden === snowControls || fakeButton.hidden === showFake) hudGeometry = undefined;
    fakeButton.hidden = !showFake;
    snowButtons.hidden = !snowControls;
    if (!snowControls) releaseDuck();
    touchCues.hidden = !touchMode || screen !== "play" || !!online?.spectator;
    game.dataset.sport = state.sportId;
    if (state.snowballConcealment && state.snowballMap?.id === "lantern-lodge") game.dataset.snowballTrialArm = "D";
    else delete game.dataset.snowballTrialArm;
    game.dataset.spectator = String(!!online?.spectator);
    game.dataset.leftHanded = String(prefs.leftHanded);
    const newMode = isNewMode(state.sportId);
    modeHud.hidden = !newMode || !["play", "starting"].includes(screen);
    modeHud.dataset.mode=state.sportId;
    const mine = state.players.find(p=>p.id===state.controlledId);
    const winter = isSnowballSport(state.sportId);
    crossingCue = winter && !lifecycle.paused && !online?.openingTicksRemaining && !online?.inputNeutralPending &&
      showsSnowballLocal(state) ? snowballTraversalCue(state, snowMovement) : null;
    const crossingId = winter && (mine?.traverse?.id || crossingCue?.id);
    const crossingAction = crossingId ? snowballTraversalAction(crossingId, observedSnowballMap(state)) : undefined;
    if (mine && snowControls) {
      const rawAction = snowballInputState(snowControlState);
      const disabled = !snowballDiveAvailable(snowControlState, rawAction) ||
        !!online?.openingTicksRemaining || !!online?.inputNeutralPending || lifecycle.paused;
      for (const [button] of moveButtons) button.disabled = disabled;
      duckButton.disabled = !!(rawAction.player?.slideTicks || rawAction.player?.slideRecovery || rawAction.player?.traverse);
      if (duckButton.disabled) releaseDuck();
      const label = crossingAction === "climb" ? "Climb" : crossingAction === "vault" ? "Vault" : "Dive";
      writeText(diveButton, label);
      if (diveButton.getAttribute("aria-label") !== label) diveButton.setAttribute("aria-label", label);
      const cooldown = snowMoveCooldown(rawAction.player?.slideReady ?? 0, snowControlState.tick);
      if (snowCooldown.hidden === !!cooldown) hudGeometry = undefined;
      snowCooldown.hidden = !cooldown;
      writeText(snowCooldown, cooldown ? `Moves ${cooldown}` : "");
    }

    const carrying = !!state.dodge?.balls.some(b=>!b.retired && b.mode.holderId===state.controlledId) || !!state.guardian && (state.guardian.orbs?.some(b=>b.possessionId===state.controlledId) ?? state.possessionId===state.controlledId);
    const reviveNear = !carrying && !!state.guardian && !!mine && state.guardian.athletes[mine.id]?.status === "active" && !!reviveTarget(state,mine);
    const winterTeams = state.sportId === "snowball-teams";
    const snow = state.snowball, snowMine = snow?.athletes[state.controlledId];
    const survivors = snow?.activeIds.filter(id => snow.athletes[id]?.health > 0).length;
    const teamAthlete = winterTeams ? state.dodge?.athletes[state.controlledId] : undefined;
    touch.setContext({
      primary: isSnowballSport(state.sportId),
      catch: !winterTeams && !carrying && !!state.dodge?.athletes[state.controlledId]?.lives,
      revive: reviveNear,
      preparedThrow: snowMine?.phase === "charge" || !!state.dodge?.athletes[state.controlledId]?.pendingThrow,
    });
    if (!winter) writeText(modeSummary, state.guardian ? `${state.guardian.descriptor.name} · ${state.guardian.descriptor.weapon.toUpperCase()} · ${state.guardian.hp} / ${state.guardian.maxHp} HP` : "3 LIVES · BEST OF THREE");
    bossMeter.hidden=!state.guardian; bossMeter.value=state.guardian?.hp??0;
    roster.hidden = !!snow;
    // Keep the Teams scoreboard stable as enemies cross sight lines. Health
    // and names in the court view still use the full per-view visibility set.
    const restrictedTeams = winterTeams && !!snowballConcealmentViewer(state);
    const hudPlayers = restrictedTeams
      ? state.players.filter(player => player.team === mine?.team) : state.players;
    const rosterSize = snow ? 0 : hudPlayers.length;
    if (winterTeams) {
      roster.dataset.teamSize = String(restrictedTeams ? rosterSize : rosterSize / 2);
    } else delete roster.dataset.teamSize;
    while(rosterCards.length>rosterSize) rosterCards.pop()!.remove();
    while (rosterCards.length < rosterSize) {
      const card = document.createElement("span");
      card.append(document.createElement("b"), document.createTextNode(""));
      roster.append(card);
      rosterCards.push(card);
    }
    rosterCards.forEach((card, i) => {
      const p = hudPlayers[i]!;
      const dodge = state.dodge?.athletes[p.id];
      const guardian = state.guardian?.athletes[p.id];
      const club = TEAMS[state.teamIds[p.team]];
      const label = p.id === state.controlledId ? "YOU" : state.guardian ? `ALLY ${i + 1}`
        : winterTeams ? (online && snowballTeamNames[p.id]) || `P${state.snowballConcealment ? Number(p.id.slice(7)) + 1 : i + 1}`
        : `P${i + 1} ${online?.spectator ? club.name.toUpperCase() : p.team === mine?.team ? "ALLY" : "RIVAL"}`;
      const status = dodge
        ? dodge.lives ? "◆".repeat(dodge.lives) + "◇".repeat(3 - dodge.lives) : "✕ OUT"
        : guardian?.status === "active" ? "♥".repeat(guardian.hp) + "♡".repeat(5 - guardian.hp)
        : guardian?.status === "down" ? `DOWN ${Math.floor(guardian.reviveTicks / GUARDIAN_RULES.reviveTicks * 100)}%` : guardian ? "✕ OUT" : "";
      // Truncate a long player name before losing the lives or revive count.
      writeText(card.firstElementChild!, label);
      if (card.lastChild!.nodeValue !== " " + status) card.lastChild!.nodeValue = " " + status;
      card.dataset.player = p.id;
      // Group lives on either side of the scoreboard without changing roster order.
      const side = state.guardian ? String(i) : String(p.team);
      if (card.dataset.side !== side) card.dataset.side = side;
      card.style.borderColor = winterTeams ? club.color : "";
      if (winterTeams) card.setAttribute("aria-label", `${label}, ${club.name}, ${dodge?.lives ?? 0} lives`);
      else card.removeAttribute("aria-label");
    });

    if (state.dodge && !winterTeams) {
      game.dataset.controlledCatch = state.dodge.athletes[state.controlledId]?.catchKind ?? "none";
      game.dataset.controlledCatchStart = String(state.dodge.athletes[state.controlledId]?.catchStart ?? -1);
    } else {
      delete game.dataset.controlledCatch;
      delete game.dataset.controlledCatchStart;
    }
    game.dataset.tick = String(state.tick);
    game.dataset.phase = state.phase;
    const controlled = state.players.find((p) => p.id === state.controlledId);
    const skater = controlled && state.sportId === "cryptcheck" ? state.hockey?.skaters[controlled.id] : undefined;
    const evasion = winter && controlled && snowballDodgePhase(controlled);
    game.dataset.controlledAction = winter && controlled?.traverse ? snowballTraversalAction(controlled.traverse.id, observedSnowballMap(state))
      : winter && controlled?.slideTicks ? snowballTravelAction(controlled) : snowMine
      ? evasion === "recover" ? "dodge-recover" : snowMine.ducking ? "duck" : snowMine.phase
      : winterTeams && teamAthlete?.ducking ? "duck"
      : winterTeams && (teamAthlete?.packUntil ?? 0) > 0 ? "gather"
      : skater?.downTicks ? "knockdown" : skater?.check ? "check" : controlled?.slideTicks ? "slide" : controlled?.slideRecovery ? "slide-recover" : controlled?.action?.kind ?? "idle";
    game.dataset.passes = String(state.stats.passes);
    game.dataset.controlledId = state.controlledId;
    game.dataset.charging = String(!!controlled?.charging);
    if (controlled) { game.dataset.playerX = String(controlled.x); game.dataset.playerY = String(controlled.y); game.dataset.aim = String(controlled.heading); }
    canvas.setAttribute("aria-label", `${online ? onlineSportLabel(state.sportId) : SPORTS[state.sportId].label} court`);
    if (screen === "play" && game.dataset.menu !== "play") {
      game.dataset.menu = "play";
      document.querySelector<HTMLElement>("#hud")!.hidden = false;
      resize();
    }
    const home = TEAMS[state.teamIds[0]], away = TEAMS[state.teamIds[1]];
    const homeNode = document.querySelector<HTMLElement>("#ivory")!, awayNode = document.querySelector<HTMLElement>("#ember")!;
    homeNode.style.backgroundImage = snow ? "none" : `url("${home.icon}")`;
    awayNode.style.backgroundImage = snow ? "none" : `url("${away.icon}")`;
    homeNode.style.color = snow ? "" : home.color; awayNode.style.color = snow ? "" : away.color;
    writeText(homeNode, snow ? `${survivors} LEFT` : state.guardian ? "TWO ALLIES" : `${home.name.toUpperCase()} ${state.score[0]}`);
    writeText(awayNode, snow ? snowMine && !online?.spectator ? `${snowMine.hits} ${snowMine.hits === 1 ? "HIT" : "HITS"}` : "SPECTATOR" : state.guardian ? `GUARDIAN ${state.guardian.hp} HP` : `${state.score[1]} ${away.name.toUpperCase()}`);
    const secs = Math.ceil((snow?.clock ?? state.remainingTicks) / 60),
      clock = document.querySelector("#clock")!;
    writeText(
      clock,
      state.mode === "practice" && !snow
        ? "PRACTICE"
        : sportId === "rift-volley"
          ? "FIRST TO 11"
          : `${state.overtime ? "OT " : ""}${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`,
    );
    clock.classList.toggle(
      "urgent",
      sportId !== "rift-volley" && (state.mode !== "practice" || !!snow) && secs <= 10,
    );
    if (newMode) writeText(prompt, snow ? state.phase === "ready"
      ? `THROWS IN ${Math.max(1, Math.ceil(state.phaseTicks / 60))}` : ""
      : online?.spectator && winterTeams && state.dodge?.subphase !== "countdown"
        ? online.sittingOut ? "SITTING OUT THIS MATCH" : "WATCHING"
        : winterTeams && snowballInputState(state).live ? "" : modeStatus(state, controlDevice()));
    else writeText(
      prompt,
      state.phase === "ready"
        ? sportId === "rift-volley"
          ? "GET READY · CLEAR THE NET"
          : sportId === "cryptcheck"
            ? "FACEOFF · WAIT FOR THE WHISTLE"
            : state.players.find((p) => p.id === state.controlledId)?.team === 1
            ? `GET READY · ← ${away.name.toUpperCase()} ATTACKS LEFT`
            : `GET READY · ${home.name.toUpperCase()} ATTACKS RIGHT →`
        : state.phase === "goal"
          ? sportId === "rift-volley"
            ? "POINT!"
            : "GOAL!"
          : state.mode === "practice"
            ? touchMode ? `Move: ${prefs.leftHanded ? "right" : "left"} half · Action: ${prefs.leftHanded ? "left" : "right"} half · Tap: contextual · Hold/release: shoot · Flick: ${sportId === "cryptcheck" ? "body-check" : "dive"}` : practicePrompt
            : state.volley
              ? state.volley.serving
                ? `${TEAMS[state.teamIds[state.volley.serveTeam]].name.toUpperCase()} SERVES · ${touchMode ? "HOLD / RELEASE TO ATTACK" : "J / LEFT MOUSE TO ATTACK"}`
                : `${TEAMS[state.teamIds[state.volley.lastContactTeam === 1 ? 1 : 0]].name.toUpperCase()} · ${state.volley.teamContacts} / 3 CONTACTS · ${touchMode ? "TAP SETS / LOW BALL DIGS · FLICK DIGS" : "K SETS · SHIFT DIGS"}`
              : "",
    );
    status.dataset.urgent = String(state.phase === "ready" || state.phase === "goal" ||
      state.dodge?.subphase === "countdown");
    if (winterTeams && mine && !online?.spectator && state.dodge?.subphase === "countdown")
      prompt.style.setProperty("--local-team-color", TEAMS[state.teamIds[mine.team]].color);
    else prompt.style.removeProperty("--local-team-color");
    if(state.guardian){game.dataset.guardianHp=String(state.guardian.hp);game.dataset.guardianSeed=String(state.guardian.descriptor.seed);game.dataset.guardianStatus=state.players.map(p=>state.guardian!.athletes[p.id].status).join(",");}
    if (snow) game.dataset.snowballHealth = (state.snowballConcealment ? state.players.map(p => p.id) : snow.activeIds)
      .map(id => snow.athletes[id].health).join(",");
    else delete game.dataset.snowballHealth;
    if (state.dodge) {
      game.dataset.dodgeLives = state.players.map(p => state.dodge!.athletes[p.id].lives).join(",");
      if (state.snowballConcealment) {
        delete game.dataset.dodgeBall;
        delete game.dataset.dodgeHolder;
      } else {
        game.dataset.dodgeBall = state.dodge.ball.state;
        game.dataset.dodgeHolder = state.dodge.ball.holderId ?? "";
      }
    }
  }
  let practicePrompt = "Move close to the orb. Hold J, then release to strike.";
  function tick() {
    frameSteps++;
    if (online) {
      online.update();
      if (online.lobby) renderLobby(online.lobby);
      observation = screen === "results" && onlineVictory ? onlineVictory.snapshot : online.observe();
      observeMusic();
      if (screen !== "play") {
        pendingEvents.push(...online.drainEvents());
        updateHud();
        return;
      }
    }
    if (screen !== "play") return;
    const now = performance.now();
    const winter = isSnowballSport(sportId);
    const state = online ? online.rawObserve() : observation;
    const winterState = winter ? snowballInputState(state) : undefined;
    const player = state.players.find(p => p.id === state.controlledId) ?? state.players[0]!;
    const map = observedSnowballMap(state);
    const trial = trialActive(state);
    const directionAtPlayer = (x: number, y: number) => trial ? trialCamera.direction(x, y)
      : snowballScreenDirection(cameraBasis, x, y, sportId, player, map);
    const snowCanControl = !!winterState?.lives && (!online || online.hasLocalControl &&
      !online.openingTicksRemaining && !!snowballInputState(observation).lives);
    if (winter && !snowCanControl && snowControlAvailable) resetInputs();
    snowControlAvailable = snowCanControl;
    const gesture = touch.consume(now);
    const controller = winter ? pad.sample() : undefined;
    if (controller?.pause && availableCamera() && orientationGate.hidden && overlay.hidden) {
      usingSnowballPad = true;
      pause();
      return;
    }
    if (trial && trialLookOpen()) {
      const keyTurn = Number(trialTurnKeys.has("KeyX")) - Number(trialTurnKeys.has("KeyZ"));
      const touchTurn = [...trialTurnPointers.values()].reduce((sum, turn) => sum + turn, 0);
      const turn = keyTurn + touchTurn + (controller?.aim.x ?? 0);
      if (turn) trialCamera.turn(Math.max(-1, Math.min(1, turn)) * .04);
    }
    const forwardAim = trial ? trialCamera.heading() : undefined;
    let lostPadCharge = false;
    if (controller?.lost) {
      const lostPrimary = snowInput.dropPad() && !winterState?.committed;
      lostPadCharge = lostPrimary && !!winterState?.charging;
      lastPadMove = undefined; lastPadDuck = false;
      if (usingSnowballPad) inputMode(false);
      if (lostPrimary) online?.releaseInput();
    } else if (controller) {
      const aimed = trial ? !!controller.aim.x : snowInput.updatePadAim(controller.aim, sportId, directionAtPlayer);
      const moved = (controller.move.x || controller.move.y) &&
        (controller.move.x !== lastPadMove?.x || controller.move.y !== lastPadMove?.y);
      const padAction = controller.strikePressed || controller.pack || controller.slide || controller.skid ||
        controller.jump || controller.fake ||
        controller.duckHeld && !lastPadDuck;
      lastPadMove = controller.move;
      lastPadDuck = controller.duckHeld;
      if (aimed || padAction || moved && !touch.visual.movement && !keys.size) {
        if (!usingSnowballPad) inputMode(false);
        usingSnowballPad = true;
      }
      if (controller.strikePressed) snowInput.setPrimary("pad", true);
      if (controller.strikeReleased) snowInput.setPrimary("pad", false, undefined, forwardAim);
      if (controller.fake && hasLocalInput())
        snowInput.requestFake(state, snowFakeAuthority(), snowCanControl, !!online?.inputNeutralPending);
    }
    const { dx, dy } = keyboardDirection();
    const keyboardMoving = !!(dx || dy);
    const screenMove = keyboardMoving ? { x: dx, y: dy } :
      touch.visual.movement ? gesture.move :
      controller && (controller.move.x || controller.move.y) && !gesture.edges.slide ? controller.move : gesture.move;
    const direction = directionAtPlayer(screenMove.x, screenMove.y);
    const magnitude = keyboardMoving ? 1 : Math.min(1, Math.hypot(screenMove.x, screenMove.y));
    const move = { x: direction.x * magnitude, y: direction.y * magnitude };
    moving = magnitude > SNOWBALL_DEAD_ZONE;
    snowMovement = winter && snowCanControl ? { moveX: move.x, moveY: move.y } : {};
    let aim: number | undefined;
    if (winter) {
      if (!trial && (gesture.aiming || gesture.edges.strikeReleased)) {
        const v = gesture.aim && directionAtPlayer(gesture.aim.x, gesture.aim.y);
        snowInput.touchAim(v ? aimHeading(v.x, v.y) : touchFacing ?? player.heading);
      }
      aim = snowInput.aim(point => {
        const bounds = geometry().canvas;
        return snowballPointerHeading(point, player, sportId, p => stage.camera.inverse(
          (p.x - bounds.left) * stage.width / bounds.width,
          (p.y - bounds.top) * stage.height / bounds.height,
        ), p => {
          const snapped = presenter.snowballAimPoint(p);
          return snowballPointerGround(cameraBasis, snapped.x, snapped.y, sportId, map);
        }, map);
      }, player.heading, forwardAim);
      if (aim === undefined && magnitude > SNOWBALL_DEAD_ZONE) aim = aimHeading(move.x, move.y);
    } else if (trial) {
      aim = gesture.edges.strikeReleased ? trialTouchHeading ?? forwardAim
        : edges.strikeReleased ? trialReleaseHeading ?? forwardAim : forwardAim;
    } else if (gesture.aim) {
      const v = screenVectorToWorld(gesture.aim.x, gesture.aim.y, sportId);
      aim = aimHeading(v.x, v.y);
    } else if (gesture.aiming || gesture.edges.strikeReleased) aim = touchFacing ?? player.heading;
    else if (pointerAim) {
      const bounds = geometry().canvas;
      const art = stage.camera.inverse(
        (pointerAim.x - bounds.left) * stage.width / bounds.width,
        (pointerAim.y - bounds.top) * stage.height / bounds.height,
      );
      const world = unprojectCourt(art.x, art.y, sportId);
      aim = aimHeading(world.x - player.x / 256, world.y - player.y / 256);
    } else if (screenMove.x || screenMove.y) aim = aimHeading(move.x, move.y);
    const passHeld = sportId === "crypt-guardian" && (keys.has("KeyK") || middleHeld || gesture.passHeld || !!secondaryAction?.held.passHeld);
    const command: CommandFrame = {
      ...edges,
      ...gesture.edges,
      ...secondaryAction?.held,
      ...(controller?.pack && { pack: true }),
      ...(winter && {
        sprintHeld: snowballSprintHeld(keys, !!controller?.sprintHeld,
          !keyboardMoving && touch.visual.movement ? touch.movementVector : undefined),
        duckHeld: keys.has("KeyC") || duckPointer !== undefined || !!controller?.duckHeld,
        ...(controller?.skid && { skid: true }),
        ...(controller?.jump && { jump: true }),
      }),
      moveX: winter ? edges.moveX ?? snowMovement.moveX : move.x,
      moveY: winter ? edges.moveY ?? snowMovement.moveY : move.y,
      aim,
      pointerAim: !winter && (trial || !!pointerAim || gesture.aiming || !!gesture.aim),
      strikeHeld: keys.has("KeyJ") || pointerHeld || gesture.strikeHeld,
      passHeld,
      slide:
        gesture.edges.slide || !!edges.slide || !!controller?.slide || secondaryAction?.held.slide || (COURT_ACTIONS[sportId].level && (keys.has("KeyI") || keys.has("ShiftLeft") || keys.has("ShiftRight"))),
    };
    if (winter) {
      // The shared touch recognizer also produces primary edges for existing
      // callers. Snowball takes its edges from the multi-source gesture.
      delete command.strikePressed;
      delete command.strikeReleased;
      delete command.strikeHeld;
      const latched = !!online?.inputNeutralPending;
      const winterCommand = snowInput.command(command, state, observation, snowCanControl, latched, snowFakeAuthority());
      snowSprintHeld = !lostPadCharge && !latched && !!winterCommand.sprintHeld;
      if (lostPadCharge && !online) session.step({ cancel: true });
      // Match the online movement cone when a move locks direction.
      else session.step(!online && (winterCommand.slide || winterCommand.skid || winterCommand.jump)
        ? quantizeCommand(winterCommand) : winterCommand);
    } else session.step(command);
    game.dataset.passHeld = String(passHeld);
    edges = {};
    trialReleaseHeading = undefined;
    if (gesture.edges.strikeReleased || gesture.edges.cancel) trialTouchHeading = undefined;
    observation = session.observe();
    capturePresentation();
    const events = session.drainEvents();
    if (ownControlSwitched(events, online?.participantId)) {
      if (winter) resetInputs();
      else {
        touch.disarmAction(); touchFacing = undefined;
        keys.delete("KeyJ");
        secondaryHeld = false; secondaryAction = undefined;
        pointerHeld = false;
        trialTouchHeading = trialTouchAction = undefined;
      }
    }
    const view = presentationView(observation);
    const viewEvents = snowballViewEvents(view, events);
    pendingEvents.push(...viewEvents);
    if (!online) {
      observeMusic();
      if (winter) audio.confirmedFlights(view, localMusicMatch);
    }
    audio.tick(view, viewEvents, !!online, online?.spectator ? null : observation.controlledId);
    if (events.some((e) => e.type === "strike" && e.team === 0))
      practicePrompt =
        sportId === "rift-volley"
          ? "K sets the ball high. Q switches control. Stay on your side of the net."
          : sportId === "cryptcheck"
            ? "K passes. Shift / I pokes; right-click passes with the puck or pokes without it; E body-checks; Space / L dashes. Move opposite your glide to brake."
            : "K passes toward your teammate. Q switches control.";
    if (events.some((e) => e.type === "pass"))
      practicePrompt = sportId === "cryptcheck"
        ? "Space / L commits a skate burst. Release movement to coast; move opposite to brake. Escape opens the menu."
        : "Space / L dashes. Escape opens the menu when you are ready to play.";
    updateHud();
    if (!online && observation.phase === "results") {
      lifecycle.stopClock();
      if (observation.guardian?.outcome === "victory") { screen="finishing";finishingElapsed=0;prompt.textContent="GUARDIAN DEFEATED"; }
      else showResults();
    }
  }
  function showResults() {
    const focus = rememberFocus(overlay);
    screen = "results";
    const s = observation;
    const snow = s.snowball;
    const contestantName = (playerId: string) => playerId === s.controlledId
      ? "You"
      : `Contestant ${Number(playerId.slice(7)) + 1}`;
    const finish = snow ? snowballFinishLabel(snow) : s.guardian
      ? `${s.guardian.descriptor.name} · ${s.guardian.hp} HP remains · ${Math.floor(s.guardian.elapsed / 60)} seconds`
      : `${s.score[0]} — ${s.score[1]}${s.dodge ? " rounds" : ""}`;
    menu(
      snow?.winnerId ? snow.winnerId === s.controlledId ? "You win" : `${contestantName(snow.winnerId)} wins` : s.guardian
        ? s.guardian.outcome === "victory"
          ? "Guardian defeated"
          : "The crypt claims the party"
        : s.winner === "draw"
          ? "A worthy draw"
          : `${TEAMS[s.teamIds[s.winner === 1 ? 1 : 0]].name} take the crown`,
      [highlandMapLabel(s.snowballMap), finish].filter(Boolean).join(" · "),
      [
        [
          s.guardian ? "Retry Guardian" : shuffle ? "Next activity" : "Rematch",
          () => {
            if (shuffle) {
              const modes: SportId[] = menuSportIds.filter(
                (id) => id !== "crypt-guardian" && id !== "snowball",
              );
              sportId = modes[(modes.indexOf(sportId) + 1) % modes.length]!;
            }
            void start(s.guardian || (snowballTrial && isSnowballSport(s.sportId)) ? s.mode : "match");
          },
        ],
        ...(s.guardian
          ? [["New Guardian", () => start(s.mode, true)] as [string, () => void]]
          : []),
        ["Title", title],
      ],
      s.mode === "practice" && isNewMode(sportId)
        ? "PRACTICE COMPLETE · UNSCORED"
        : snow ? "MATCH COMPLETE"
        : sportId === "rift-volley"
          ? "MATCH COMPLETE"
          : "FULL TIME",
    );
    const stats = document.createElement("p");
    stats.className = "fine";
    const teamName =
      TEAMS[
        s.teamIds[s.players.find((p) => p.id === s.controlledId)?.team ?? 0]
      ].name.toUpperCase();
    if (s.sportId === "snowball-teams") {
      // Solo results have both sides. Online victory panels use the final roster.
      const teams = "capture" in session ? session.capture().state.teamStats : undefined;
      const throws = teams ? teams[0].shots + teams[1].shots : s.stats.shots;
      stats.textContent = `${throws} ${teams ? "total" : "team"} ${throws === 1 ? "throw" : "throws"} · First to two rounds`;
    } else {
      stats.textContent = s.guardian
        ? `${s.stats.shots} orb strikes · ${s.stats.passes} ally passes · Seed ${s.guardian.descriptor.seed}`
        : s.dodge
          ? `${s.stats.shots} throws · ${s.stats.passes} passes · Best of three rounds`
          : sportId === "rift-volley"
            ? `${teamName} · ${s.stats.shots} attacks · ${s.stats.goals} points · ${s.stats.passes} sets`
            : `${teamName} · ${s.stats.shots} shots · ${s.stats.goals} goals · ${s.stats.passes} completed passes`;
    }
    if (snow) {
      const placements = document.createElement("ul");
      placements.className = "snow-placements";
      placements.setAttribute("aria-label", "Final standings");
      for (const placement of snow.placements) {
        const row = document.createElement("li");
        row.dataset.local = String(placement.playerId === s.controlledId);
        for (const value of [`#${placement.place}`, contestantName(placement.playerId),
          `${placement.health} HP`, `${placement.hits} ${placement.hits === 1 ? "hit" : "hits"}`]) {
          const cell = document.createElement("span");
          cell.textContent = value;
          row.append(cell);
        }
        placements.append(row);
      }
      const finale = snowballFinale(snow, id => ({
        name: contestantName(id),
        skin: id === s.controlledId ? matchSnowballSkin : undefined,
      }));
      const actions = overlay.querySelector(".menu-actions")!;
      const details = document.createElement("div");
      details.className = "snowball-results-details";
      details.setAttribute("role", "region");
      details.setAttribute("aria-label", "Match details");
      details.tabIndex = 0;
      for (const child of [...overlay.children]) {
        if (child !== actions) details.append(child);
      }
      if (finale) details.append(renderSnowballFinale(finale, prefs.reducedMotion, presenter.loadSnowballFinaleAtlas));
      details.append(placements);
      overlay.classList.add("snowball-results");
      overlay.prepend(details);
    } else overlay.append(stats);
    restoreFocus(overlay, focus);
  }
  const movement = new Set([
    "KeyW",
    "KeyA",
    "KeyS",
    "KeyD",
    "ArrowUp",
    "ArrowDown",
    "ArrowLeft",
    "ArrowRight",
  ]);
  const playKeys = new Set([
    ...movement,
    "KeyJ",
    "KeyK",
    "KeyL",
    "Space",
    "KeyQ",
    "KeyB",
    "KeyI",
    "ShiftLeft",
    "ShiftRight",
  ]);
  document.addEventListener("pointerlockchange", () => {
    if (document.pointerLockElement === canvas) {
      if (!trialLookOpen()) releaseTrialMouse();
      else trialLocked = true;
    } else if (trialLocked) {
      trialLocked = false;
      if (trialLookOpen()) pause();
    }
  }, { signal });
  function centerTrialCamera() {
    const player = trialActor(observation);
    if (player && trialLookOpen()) trialCamera.home(player.x, player.y);
  }
  for (const [turn, glyph, label] of [[-1, "↶", "Turn left"], [1, "↷", "Turn right"]] as const) {
    const control = document.createElement("button");
    control.type = "button";
    control.textContent = glyph;
    control.setAttribute("aria-label", label);
    control.addEventListener("click", event => {
      if (event.detail === 0 && trialLookOpen()) trialCamera.turn(turn * .18);
    }, { signal });
    control.addEventListener("pointerdown", event => {
      if (!trialLookOpen() || event.button !== 0) return;
      event.preventDefault();
      control.setPointerCapture(event.pointerId);
      trialTurnPointers.set(event.pointerId, turn);
      trialCamera.turn(turn * .06);
    }, { signal });
    for (const event of ["pointerup", "pointercancel", "lostpointercapture"] as const)
      control.addEventListener(event, e => trialTurnPointers.delete(e.pointerId), { signal });
    trialTouchControls.append(control);
  }
  const trialSwitch = button("Switch", () => {
    if (trialLookOpen()) edges.switch = true;
  });
  trialTouchControls.append(button("Center", centerTrialCamera), trialSwitch);
  window.addEventListener(
    "keydown",
    (e) => {
      if (cameraEdit && e.code === "Tab") {
        const controls = cameraEdit.panel.controls;
        const first = controls[0], last = controls.at(-1);
        if (!controls.some(control => control === document.activeElement) || (!e.shiftKey && document.activeElement === last) || (e.shiftKey && document.activeElement === first)) {
          e.preventDefault();
          (e.shiftKey ? last : first)?.focus();
        }
        return;
      }
      if (e.code === "Escape") {
        if (e.repeat) return;
        e.preventDefault();
        if (screen === "play") pause();
        else if (cameraEdit) dismissCameraEdit();
        else if (screen === "pause") resume();
        else if (screen === "snow-character-setup" && snowballTrial) title();
        return;
      }
      if (import.meta.env.DEV && e.code === "Backquote") {
        debug = !debug;
        presenter.setDebug(debug);
        return;
      }
      if (friendsPanel.querySelector("details")?.open) return;
      const winter = isSnowballSport(sportId);
      if (["KeyG", "KeyZ", "KeyX", "KeyH"].includes(e.code)) {
        const valid = !e.altKey && !e.ctrlKey && !e.metaKey && !e.isComposing && !e.defaultPrevented &&
          !(e.target instanceof Element && e.target.closest("input, select, textarea, [contenteditable], dialog[open]"));
        if (!valid || (e.code !== "KeyH"
          ? !trialActor(observation) || !hasLocalInput()
          : !trialLookOpen())) return;
        e.preventDefault();
        if (e.repeat) return;
        if (e.code === "KeyG") cycleTrialCamera();
        else if (e.code === "KeyH") centerTrialCamera();
        else trialTurnKeys.add(e.code);
        return;
      }
      if (e.code === "KeyV") {
        if (cameraEdit || trialActive() || !availableCamera() || !orientationGate.hidden || e.repeat || e.altKey || e.ctrlKey ||
            e.metaKey || (e.shiftKey && !(winter && screen === "play" && overlay.hidden && snowballSprintHeld(keys, false))) ||
            e.isComposing || e.defaultPrevented ||
            e.target instanceof Element && e.target.closest("input, select, textarea, [contenteditable], dialog[open]") ||
            !(screen === "play" && overlay.hidden || screen === "pause" && overlay.querySelector("#snowball-camera"))) return;
        e.preventDefault();
        cycleCamera();
        return;
      }
      const snowballKey = winter && ["KeyE", "KeyC", "KeyF", "KeyR", "KeyU"].includes(e.code);
      if (screen !== "play" || !playKeys.has(e.code) && !snowballKey && !(sportId === "cryptcheck" && e.code === "KeyE")) return;
      if (
        e.target instanceof HTMLElement &&
        e.target.closest("button,input,select,textarea")
      )
        return;
      e.preventDefault();
      if (e.repeat) return;
      inputMode(false);
      keys.add(e.code);
      if (movement.has(e.code)) {
        if (winter) snowInput.keyboardMove();
        else pointerAim = undefined;
      }
      if (e.code === "KeyJ") {
        if (winter) {
          snowballMouse = false;
          snowInput.setPrimary("key", true);
        }
        else edges.strikePressed = true;
      }
      if (winter && e.code === "KeyF") requestSnowballFake();
      if (e.code === "KeyK" || e.code === "KeyR") {
        if (winter) pressSnowMove("skid");
        else edges.pass = true;
      }
      if (e.code === "Space" || e.code === "KeyL") {
        if (winter) pressSnowMove("slide");
        else edges.dash = true;
      }
      if (e.code === "KeyQ" || e.code === "KeyU") {
        if (winter) pressSnowMove("jump");
        else edges.switch = true;
      }

      if (sportId === "cryptcheck" && e.code === "KeyE") edges.check = true;
      if (isSnowballSport(sportId) && e.code === "KeyE") edges.pack = true;
      if (e.code === "KeyI" || !winter && (e.code === "ShiftLeft" || e.code === "ShiftRight")) pressSnowMove("slide");
    },
    { signal },
  );
  window.addEventListener(
    "keyup",
    (e) => {
      if (screen === "play" && e.code === "KeyJ" && keys.has("KeyJ")) {
        const heading = trialHeading();
        if (isSnowballSport(sportId)) snowInput.setPrimary("key", false, undefined, heading);
        else {
          trialReleaseHeading ??= heading;
          edges.strikeReleased = true;
        }
      }
      keys.delete(e.code);
      trialTurnKeys.delete(e.code);
    },
    { signal },
  );
  canvas.addEventListener(
    "pointermove",
    (e) => {
      if (e.pointerType === "touch") {
        if (!capturedTouches.has(e.pointerId) || screen !== "play") return;
        e.preventDefault(); touch.movePointer(e.pointerId, e.clientX, e.clientY, performance.now()); drawTouchCues(); return;
      }
      if (trialActive()) {
        if (e.movementX && trialLookOpen()) {
          inputMode(false);
          snowballMouse = true;
          trialCamera.turn(e.movementX * .006);
        }
        return;
      }
      if (screen === "play" && (e.movementX || e.movementY)) {
        const point = { x: e.clientX, y: e.clientY };
        if (isSnowballSport(sportId)) {
          inputMode(false);
          snowballMouse = true;
          snowInput.pointer(point);
        } else pointerAim = point;
      }
    },
    { signal },
  );
  window.addEventListener("pointermove", e => {
    if (screen !== "play" || trialActive() || !pointerHeld || e.pointerType === "touch" || e.target === canvas ||
        !isSnowballSport(sportId)) return;
    snowInput.pointer({ x: e.clientX, y: e.clientY });
  }, { signal });
  // Reserve both thumbs for the court. Chromium can defer animation frames
  // while deciding whether a second touch begins a browser gesture.
  for (const target of [canvas, snowButtons]) {
    target.addEventListener("touchstart", event => {
      if (screen === "play" && isSnowballSport(sportId) && event.cancelable) event.preventDefault();
    }, { passive: false, signal });
  }
  canvas.addEventListener(
    "pointerdown",
    (e) => {
      if (screen !== "play" || friendsPanel.querySelector("details")?.open) return;
      void audio.engine.unlock();
      inputMode(e.pointerType === "touch");
      if (e.pointerType === "touch") {
        e.preventDefault();
        pointerAim = undefined;
        if (!touch.visual.action) touchFacing = observation.players.find(p => p.id === observation.controlledId)?.heading;
        const bounds = canvas.getBoundingClientRect();
        if (!touchPointAvailable(e.clientX, e.clientY)) return;
        const target = teammateAt(e.clientX, e.clientY);
        const movementHalf = (e.clientX < bounds.left + bounds.width / 2) !== prefs.leftHanded;
        if (!movementHalf && !touch.visual.action && trialActive()) trialTouchAction = e.pointerId;
        touch.down(e.pointerId, e.clientX, e.clientY, performance.now(), target, movementHalf ? "move" : "action");
        capturedTouches.add(e.pointerId);
        canvas.setPointerCapture(e.pointerId);
        drawTouchCues(); return;
      }
    },
    { signal },
  );
  // Mouse buttons have independent down/up edges even when chorded. Pointer
  // down/up only report the first/last button and cannot represent this mapping.
  canvas.addEventListener("mousedown", e => {
      if (screen !== "play" || touchMode || friendsPanel.querySelector("details")?.open) return;
      e.preventDefault();
      const point = { x: e.clientX, y: e.clientY };
      const winter = isSnowballSport(sportId);
      if (winter) {
        inputMode(false);
        snowballMouse = true;
        if (!trialActive()) snowInput.pointer(point);
      } else if (!trialActive()) pointerAim = point;
      if (e.button === 0) {
        pointerHeld = true;
        if (winter) snowInput.setPrimary("pointer", true);
        else edges.strikePressed = true;
      }
      if (e.button === 2) {
        if (!secondaryHeld) {
          secondaryAction = resolveCourtAction(online ? online.rawObserve() : session.observe(), "contextual");
          Object.assign(edges, secondaryAction.press);
          if (secondaryAction.press.slide && isSnowballSport(sportId)) pressSnowMove("slide");
        }
        secondaryHeld = true;
      }
      if (!isSnowballSport(sportId) && e.button === 1) { edges.pass = true; middleHeld=true; }
  }, { signal });
  window.addEventListener(
    "pointerup",
    (e) => {
      if (e.pointerType === "touch") {
        if (!capturedTouches.has(e.pointerId)) return;
        if (e.pointerId === trialTouchAction) {
          trialTouchHeading = trialHeading();
          trialTouchAction = undefined;
        }
        if (screen === "play") touch.up(e.pointerId, e.clientX, e.clientY, performance.now());
        releaseTouch(e.pointerId); drawTouchCues(); return;
      }
    },
    { signal },
  );
  window.addEventListener("mouseup", e => {
      if (e.button === 1) middleHeld=false;
      if (e.button === 2) { secondaryHeld = false; secondaryAction = undefined; }
      if (e.button === 0) {
        if (screen === "play" && pointerHeld) {
          const heading = trialHeading();
          if (isSnowballSport(sportId)) snowInput.setPrimary("pointer", false, { x: e.clientX, y: e.clientY }, heading);
          else {
            trialReleaseHeading ??= heading;
            edges.strikeReleased = true;
          }
        }
        pointerHeld = false;
      }
  }, { signal });
  canvas.addEventListener(
    "pointercancel",
    (e) => {
      if (e.pointerType === "touch" && !capturedTouches.has(e.pointerId)) return;
      cancel();
    },
    { signal },
  );
  canvas.addEventListener("lostpointercapture", (e) => { if (capturedTouches.has(e.pointerId)) cancel(); }, { signal });
  canvas.addEventListener("auxclick", e => { if (screen === "play") e.preventDefault(); }, { signal });
  canvas.addEventListener("contextmenu", (e) => e.preventDefault(), { signal });
  function releaseTouch(id: number) {
    capturedTouches.delete(id);
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  }
  function measureHud() {
    const interactive = [scoreboard, duckButton, fakeButton, rendererRetry, ...moveButtons.map(([button]) => button),
      ...game.querySelectorAll<HTMLElement>("#friends-panel:not([hidden]) > details")]
      .map(element => element.getBoundingClientRect())
      .filter(rect => rect.width > 0 && rect.height > 0);
    const labels = game.dataset.opening === "true" ? [] : [status, modeSummary, bossMeter, roster, moves.element, snowCooldown, rendererNotice];
    const exclusions = [...interactive, ...labels.map(element => element.getBoundingClientRect())
      .filter(rect => rect.width && rect.height)];
    return { game: game.getBoundingClientRect(), canvas: canvas.getBoundingClientRect(), interactive, exclusions };
  }
  function geometry() {
    return hudGeometry ??= measureHud();
  }
  function touchPointAvailable(x: number, y: number, radius = 0,
    rect = geometry().game, blocks = geometry().interactive) {
    return x - radius >= rect.left + Math.max(20, viewportInsets.left) &&
      x + radius <= rect.right - Math.max(20, viewportInsets.right) &&
      y - radius >= rect.top + viewportInsets.top &&
      y + radius <= rect.bottom - viewportInsets.bottom &&
      !blocks.some(block => x + radius > block.left && x - radius < block.right &&
        y + radius > block.top && y - radius < block.bottom);
  }
  function teammateTargets() {
    if (!touchMode || screen !== "play" || online?.spectator || trialActive()) return [];
    const eligible = eligibleTouchTeammates(observation, online ? online.controllerOwners : null, online?.participantId ?? null);
    if (!eligible.length) return [];
    const displayed = new Map(displayedObservation.players.map(player => [player.id, player]));
    const bounds = geometry().canvas, rect = geometry().game, blocks = geometry().interactive;
    return eligible.flatMap(({ id }) => {
      const p = displayed.get(id);
      if (!p) return [];
      const foot = screenCourt(p.x / 256, p.y / 256, observation);
      const point = stage.camera.project(foot.x, foot.y - 10);
      const x = bounds.left + point.x / stage.width * bounds.width;
      const y = bounds.top + point.y / stage.height * bounds.height;
      return touchPointAvailable(x, y, 22, rect, blocks) ? [{ id, x: x - rect.left, y: y - rect.top }] : [];
    });
  }
  function teammateAt(x: number, y: number) {
    const rect = geometry().game;
    const hits = teammateTargets().filter(p => Math.hypot(p.x + rect.left - x, p.y + rect.top - y) <= 22);
    return hits.length === 1 ? hits[0]!.id : undefined;
  }
  function drawTouchCues() {
    if (touchCues.hidden || !touchMode) return;
    const rect = geometry().game, visual = touch.visual;
    for (const [element, value] of [[moveCue, visual.movement], [actionCue, visual.action]] as const) {
      element.hidden = !value || screen !== "play";
      if (!value) continue;
      element.style.left = `${value.anchor.x - rect.left}px`; element.style.top = `${value.anchor.y - rect.top}px`;
      (element.firstElementChild as HTMLElement).style.transform = `translate(${value.point.x - value.anchor.x}px, ${value.point.y - value.anchor.y}px)`;
    }
    actionCue.dataset.phase = visual.action?.phase ?? "";
    const targets = teammateTargets();
    while (teammateCues.children.length > targets.length) teammateCues.lastChild!.remove();
    targets.forEach((p, i) => {
      let cue = teammateCues.children[i] as HTMLElement | undefined;
      if (!cue) { cue = document.createElement("div"); cue.className = "touch-teammate"; teammateCues.append(cue); }
      cue.style.left = `${p.x}px`; cue.style.top = `${p.y}px`; cue.dataset.player = p.id;
    });
  }
  scoreboard.setAttribute("role", "button"); scoreboard.tabIndex = 0;
  scoreboard.setAttribute("aria-label", "Pause game");
  scoreboard.setAttribute("aria-describedby", "ivory clock ember");
  scoreboard.addEventListener("click", () => { if (screen === "play") pause(); }, { signal });
  scoreboard.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (screen === "play") pause(); } }, { signal });
  // BrowserLifecycle already owns blur/orientation cancellation and pause.
  function matchSurface() {
    return ["starting", "online-starting", "play", "pause", "help", "finishing", "results"].includes(screen) ||
      screen === "settings" && returnScreen === "pause";
  }
  function wantsFollow(state: typeof observation) {
    if (isHighlandMap(state.snowballMap?.id)) return !online;
    return (!online || online.hasLocalControl) && (state.sportId === "snowball" ? !prefs.snowballOverview :
      state.sportId === "snowball-teams" && prefs.snowballTeamFollow);
  }
  function followPlayer(state: typeof observation) {
    if (!isSnowballSport(state.sportId) || (!wantsFollow(state) && cameraZoom <= 1) ||
      state.phase === "results" || ["results", "finishing"].includes(screen) ||
      online && (isHighlandMap(state.snowballMap?.id) || online.spectator || online.status !== "joined") ||
      !(state.snowball?.athletes[state.controlledId]?.health ?? state.dodge?.athletes[state.controlledId]?.lives)) return;
    return state.players.find(player => player.id === state.controlledId);
  }
  function matchViewport(width: number, height: number, state: typeof observation, hasTarget: boolean) {
    followEligible = hasTarget;
    readableFollow = hasTarget && wantsFollow(state);
    return cryptballViewport(width, height, state.sportId, readableFollow,
      viewportInsets, cameraBasis, cameraZoom, hasTarget, observedSnowballMap(state));
  }
  function prepareCamera(state: typeof observation) {
    if (!viewport) {
      stage.camera.pan(0, 0);
      presenter.setViewport({ x: 0, y: 0, width: VIEW.width, height: VIEW.height });
      canvas.dataset.cameraMode = "menu";
      delete canvas.dataset.cameraPreset;
      return;
    }
    const p = followPlayer(state);
    const changedMap = viewport.map !== observedSnowballMap(state);
    if (changedMap) cameraOrigin = undefined;
    if (changedMap || followEligible !== !!p || readableFollow !== (!!p && wantsFollow(state)) ||
        viewport.sport !== state.sportId || viewport.basis !== cameraBasis || viewport.zoom !== cameraZoom) {
      const next = matchViewport(viewport.css.width, viewport.css.height, state, !!p);
      if (next.scale !== viewport.scale) {
        resizeMatchViewport(stage, next);
        hudGeometry = undefined;
      }
      viewport = next;
    }
    const layout = viewport;
    const connection = String(online?.status === "reconnecting");
    if (status.dataset.connection !== connection) {
      status.dataset.connection = connection;
      hudGeometry = undefined;
    }
    const { game: rect, exclusions } = geometry();
    const scale = layout.scale;
    const active = layout.mode === "follow" && p;
    const epoch = online?.lobby?.epoch ?? localMusicMatch;
    const reset = cameraPlayer !== p?.id || cameraSession !== online || cameraEpoch !== epoch;
    const focus = { ...layout.focus };
    const uiBottom = Math.max(0, ...exclusions.filter(block => block.top < rect.top + rect.height / 3 &&
      block.left < rect.left + rect.width / 2 && block.right > rect.left + rect.width / 2)
      .map(block => (block.bottom - rect.top + 4) / scale));
    focus.height = Math.max(1, focus.height - Math.max(0, uiBottom - focus.y));
    focus.y = Math.max(focus.y, uiBottom);
    const origin = active
      ? followCryptballOrigin(layout, screenCourt(p.x / 256, p.y / 256, state),
        reset ? undefined : cameraOrigin, focus)
      : layout.overview;
    cameraOrigin = active ? origin : undefined;
    cameraPlayer = p?.id ?? "";
    cameraSession = online;
    cameraEpoch = epoch;
    if (stage.camera.x !== origin.x || stage.camera.y !== origin.y) stage.camera.pan(origin.x, origin.y);
    presenter.setViewport({ ...layout.size, ...origin }, exclusions.map(block => ({
      x: origin.x + (block.left - rect.left) / scale, y: origin.y + (block.top - rect.top) / scale,
      width: block.width / scale, height: block.height / scale,
    })), viewportInsets, scale, !!active);
    canvas.dataset.cameraMode = layout.mode;
    canvas.dataset.cameraPreset = !availableCamera() ? "Standard" : cameraEdit
      ? cameraEdit.reset ? cameraEdit.draft.source : cameraEdit.draft !== cameraEdit.opening ? "Custom" : prefs.snowballCamera
      : prefs.snowballCamera;
    canvas.dataset.cameraX = String(origin.x);
    canvas.dataset.cameraY = String(origin.y);
    canvas.dataset.cameraScale = String(scale);
    game.dataset.frameHeight = String(layout.size.height);
  }
  function resize() {
    if (!stage.app.renderer || screen === "frame-error") return;
    const inset = getComputedStyle(document.body);
    viewportInsets = {
      left: parseFloat(inset.paddingLeft), right: parseFloat(inset.paddingRight),
      top: parseFloat(inset.paddingTop), bottom: parseFloat(inset.paddingBottom),
    };
    const safeX = viewportInsets.left + viewportInsets.right;
    const safeY = viewportInsets.top + viewportInsets.bottom;
    const visual = window.visualViewport;
    const width = Math.min(innerWidth, visual?.width ?? innerWidth);
    const height = Math.min(innerHeight, visual?.height ?? innerHeight);
    const full = matchSurface();
    const cameraChanged = syncCamera();
    game.dataset.surface = full ? "match" : "menu";
    if (full) {
      game.style.left = `${visual?.offsetLeft ?? 0}px`;
      game.style.top = `${visual?.offsetTop ?? 0}px`;
      game.style.width = `${width}px`;
      game.style.height = `${height}px`;
      if (!viewport || viewport.css.width !== width || viewport.css.height !== height) cameraOrigin = undefined;
      viewport = matchViewport(width, height, displayedObservation, !!followPlayer(displayedObservation));
      resizeMatchViewport(stage, viewport);
    } else {
      viewport = undefined;
      cameraOrigin = undefined;
      const availableWidth = Math.max(1, width - safeX - (touchMode ? 8 : 32));
      const availableHeight = Math.max(1, height - safeY - (touchMode ? 24 : 64));
      const scale = fitCryptballScale(availableWidth, availableHeight);
      const courtHeight = VIEW.height * scale;
      const setupHeight = width <= 600 && height > width
        ? Math.min(height - safeY - 24, 760)
        : Math.max(courtHeight, Math.min(availableHeight, 640));
      game.style.left = game.style.top = "";
      game.style.width = `${VIEW.width * scale}px`;
      game.style.height = `${game.dataset.menu === "setup" ? setupHeight : courtHeight}px`;
      game.dataset.frameHeight = String(VIEW.height);
      resizeCryptball(stage, root);
    }
    hudGeometry = undefined;
    prepareCamera(displayedObservation);
    syncCourt();
    if (cameraChanged && full) redrawPresentation?.();
    renderCourt(lastCourtFrame && { ...lastCourtFrame, events: [] });
    drawTouchCues();
    syncOrientation();
  }
  const hudSize = new ResizeObserver(entries => {
    hudGeometry = undefined;
    if (entries.some(entry => entry.target === scoreboard))
      game.style.setProperty("--score-height", `${Math.max(44, scoreboard.offsetHeight)}px`);
  });
  for (const element of [game, canvas, scoreboard, status, modeHud, modeSummary, roster, moves.element, snowButtons, friendsPanel])
    hudSize.observe(element);
  friendsPanel.addEventListener("toggle", () => { hudGeometry = undefined; }, { capture: true, signal });
  window.addEventListener("resize", resize, { signal });
  window.visualViewport?.addEventListener("resize", resize, { signal });
  window.visualViewport?.addEventListener("scroll", resize, { signal });
  function dispose() {
    if (disposed) return;
    disposed = true;
    releaseTrialMouse();
    dismissCameraEdit(false);
    releaseLandscape();
    orientationGate.hidden = true;
    game.inert = false;
    onlineJoinGeneration++;
    if (online) online.disconnectForReload();
    lifecycle.dispose();
    abort.abort();
    hudSize.disconnect();
    performanceDiagnostics.dispose();
    friendsSession?.disconnectForReload();
    friendsPanel.remove();
    setupAnnouncement.remove();
    game.removeAttribute("data-moves");
    modeHud.remove(); moves.element.remove(); snowButtons.remove(); localSnowStatus.remove();
    touchCues.remove();
    openingGuide.dispose();
    court.dispose();
    game.removeAttribute("data-trial-camera");
    trialHud.remove();
    rendererNotice.remove();
    clearTimeout(cameraAnnouncementTimer);
    cameraAnnouncement.remove();
    presenter.dispose();
    stage.dispose();
    void audio.engine.dispose();
  }
  menu("Opening the gates", "Loading court and athletes…", []);
  try {
    await stage.init();
    classicBackground = stage.app.renderer.background.color.toNumber();
    stage.app.renderer.background.alpha = 1;
    resize();
    await presenter.init((progress) => {
      overlay.querySelector("p:not(.eyebrow)")!.textContent =
        `Loading court and athletes… ${Math.round(progress * 100)}%`;
    });
    await presenter.prewarm(observation);
    audio.volumes(prefs.music, prefs.effects);
    title();
    lifecycle.schedule();
    const group = new URL(location.href).searchParams.get("group");
    if (group) {
      try { playerName = sessionStorage.getItem("cryptball-friends-name") ?? ""; } catch {}
      let membership = false;
      try { membership = !!sessionStorage.getItem(`cryptball-friends:${BUILD}:${PROTOCOL}:${group}`); } catch {}
      const courtId = new URL(location.href).searchParams.get("court") ?? undefined;
      // title() folds Teams into the Snowball menu entry; an invite keeps the court's exact sport.
      if (courtId && isSportId(requestedSport)) sportId = requestedSport;
      if (playerName && membership) { restoringGroupCourt = true; void enterFriends(group, courtId); } else friends(group, courtId);
    }
    const invite = new URL(location.href).searchParams.get("room");
    if (!group && invite) {
      if (isSportId(requestedSport)) sportId = requestedSport;
      joinOnline("join", invite);
    }
  } catch (error) {
    notice.textContent = String(error);
    menu("The gates are stuck", "A required asset failed to load.", [
      ["Retry", () => location.reload()],
    ]);
  }
  if (import.meta.hot) import.meta.hot.dispose(dispose);
}
