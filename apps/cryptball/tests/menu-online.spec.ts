import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { join as joinPath } from "node:path";
import type { FriendsDirectory } from "../friends-protocol";
import type { Lobby } from "../protocol";

async function identify(page: Page, name: string) {
  await page.getByRole("textbox", { name: "Player name" }).fill(name);
  await page.locator("form button[type=submit]").click();
}

function captureSpectatorEvidence(page: Page, info: TestInfo, filename: string) {
  return page.screenshot({
    path: process.env.CRYPTBALL_SPECTATOR_SCREENSHOTS
      ? joinPath(process.env.CRYPTBALL_SPECTATOR_SCREENSHOTS, filename)
      : info.outputPath(filename),
  });
}

function dodge(page: Page) {
  return page.locator("#overlay .friends-sport").filter({
    has: page.getByRole("heading", { name: "Crypt Dodge", exact: true }),
  });
}

test("an outdated friends chunk offers a reload that restores the lobby", async ({ page }) => {
  const friendsChunk = /\/assets\/friends-[^/]+\.js$/;
  await page.route(friendsChunk, route => route.fulfill({ status: 404 }));
  await page.goto("/games/cryptball/");
  const openFriends = async () => {
    await page.getByRole("button", { name: "Play online", exact: true }).click();
    await page.getByRole("button", { name: "Play with friends", exact: true }).click();
    await identify(page, "Mira");
  };
  await openFriends();
  await expect(page.getByRole("heading", { name: "Group unavailable" })).toBeVisible();
  await page.unroute(friendsChunk);
  await page.getByRole("button", { name: "Refresh game", exact: true }).click();
  await openFriends();
  await expect(page.locator("#overlay .friends-sport")).toHaveCount(6);
});

for (const flow of ["quick match", "friends court"] as const) {
  test(`a missing session module offers Refresh game for a ${flow}`, async ({ page }) => {
    await page.route(/\/assets\/session-[^/]+\.js$/, route => route.fulfill({ status: 404 }));
    await page.goto("/games/cryptball/");
    await page.getByRole("button", { name: "Play online", exact: true }).click();
    const quick = flow === "quick match";
    await page.getByRole("button", { name: quick ? "Find a match" : "Play with friends", exact: true }).click();
    await identify(page, "Mira");
    if (!quick) await dodge(page).getByRole("button").first().click();
    await expect(page.getByRole("button", { name: "Refresh game" })).toBeVisible();
  });
}

test("an outdated matchmaking client offers Refresh game", async ({ page }) => {
  await page.route("**/matchmake/joinOrCreate/cryptball", route => route.fulfill({
    status: 523,
    json: { code: 523, error: "Refresh to update Cryptball" },
  }));
  await page.goto("/games/cryptball/");
  await page.getByRole("button", { name: "Play online", exact: true }).click();
  await page.getByRole("button", { name: "Find a match", exact: true }).click();
  await identify(page, "Mira");
  await expect(page.getByRole("button", { name: "Refresh game" })).toBeVisible();
});

test("a shared friends link admits named players, starts Dodge and lets a third browser watch and queue", async ({
  browser,
}, testInfo) => {
  const host = await browser.newPage({
    viewport: { width: 800, height: 500 },
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const guest = await browser.newPage({
    viewport: { width: 390, height: 844 },
  });
  const viewer = await browser.newPage();
  const viewerConnections: import("@playwright/test").WebSocketRoute[] = [];
  await viewer.routeWebSocket(
    (url) => url.port === "2568",
    (socket) => {
      socket.connectToServer();
      viewerConnections.push(socket);
    },
  );
  const errors: string[] = [];
  for (const page of [host, guest, viewer])
    page.on("pageerror", (error) => errors.push(error.message));
  try {
    await host.goto("/games/cryptball/");
    await host
      .getByRole("button", { name: "Play online", exact: true })
      .click();
    await host
      .getByRole("button", { name: "Play with friends", exact: true })
      .click();
    await host.route("**/matchmake/create/friends", route => route.abort(), { times: 1 });
    await identify(host, "Mike");
    await expect(host.getByText(/Cannot reach the multiplayer service/)).toBeVisible();
    await host.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(host.locator("#overlay .friends-sport")).toHaveCount(6);
    await host
      .getByRole("button", { name: /Copy (group invite|lobby link)/i })
      .click();
    const link = await host.evaluate(() => navigator.clipboard.readText());
    expect(new URL(link).origin).toBe(new URL(host.url()).origin);
    await dodge(host).getByRole("button").first().click();
    await guest.goto(link);
    await guest.route("**/matchmake/joinOrCreate/friends", route => route.abort(), { times: 1 });
    await identify(guest, "Jeff");
    await expect(guest.getByText(/Cannot reach the multiplayer service/)).toBeVisible();
    await guest.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(dodge(guest)).toContainText("Mike");
    await guest.screenshot({ path: testInfo.outputPath("friends-phone.png") });
    await dodge(guest)
      .getByRole("button", { name: /^(Join|Join court)$/i })
      .click();
    await expect(host.locator(".lobby-roster")).toContainText("Jeff");
    await host.screenshot({
      path: testInfo.outputPath("friends-court-short.png"),
    });
    await host
      .getByRole("button", { name: /^Start( with bots| match)?$/ })
      .click();
    await expect(host.locator("#game")).toHaveAttribute(
      "data-sport",
      "crypt-dodge",
    );
    await viewer.goto(host.url());
    await identify(viewer, "Jo");
    await expect(viewer.locator("#game")).toHaveAttribute(
      "data-sport",
      "crypt-dodge",
    );
    const panel = viewer.locator("#friends-panel");
    if ((await panel.locator("details").getAttribute("open")) === null)
      await panel.locator("summary").click();
    await panel.getByRole("button", { name: "Play next", exact: true }).click();
    await expect(viewer.getByText(/queued|in line/i).first()).toBeVisible();
    await expect(viewer.locator("#game")).toHaveAttribute(
      "data-spectator",
      "true",
    );
    await expect(host.locator("#game")).toHaveAttribute(
      "data-spectator",
      "false",
    );
    await expect(viewer.locator("#game")).toHaveAttribute(
      "data-tick",
      /^[1-9]\d*$/,
    );
    const viewerTick = await viewer.locator("#game").getAttribute("data-tick");
    await expect(viewer.locator("#game")).not.toHaveAttribute(
      "data-tick",
      viewerTick!,
    );
    // The load fixture exercises the real 64 KiB cutoff. Deliver its close
    // code to a real browser here to exercise automatic watch-only recovery.
    const previousConnections = viewerConnections.length;
    const slowCourt = viewerConnections.at(-1)!;
    await slowCourt.close({ code: 4001, reason: "Connection too slow" });
    await expect
      .poll(() => viewerConnections.length, { timeout: 15000 })
      .toBeGreaterThan(previousConnections);
    await expect(panel.locator("summary")).toContainText("Watching");
    await expect(panel.locator("summary")).not.toContainText("Queued");
    await expect(viewer.locator("#game")).toHaveAttribute(
      "data-controlled-id",
      "",
    );
    const guestControlledId = await guest.locator("#game").getAttribute("data-controlled-id");
    expect(guestControlledId).toBeTruthy();
    await guest.reload();
    await expect(guest.locator("#game")).toHaveAttribute(
      "data-sport",
      "crypt-dodge",
      { timeout: 15000 },
    );
    await expect(guest.locator("#game")).toHaveAttribute(
      "data-spectator",
      "false",
    );
    await expect(guest.locator("#game")).toHaveAttribute(
      "data-tick",
      /^[1-9]\d*$/,
    );
    await expect(guest.locator("#game")).toHaveAttribute("data-controlled-id", guestControlledId!);
    // An expired/missing seat token must settle as a watcher before success is shown.
    await guest.evaluate(() => {
      for (const key of Object.keys(sessionStorage))
        if (key.startsWith("cryptball-reconnect:")) sessionStorage.removeItem(key);
    });
    await guest.reload();
    await expect(guest.locator("#game")).toHaveAttribute("data-spectator", "true", { timeout: 15000 });
    await expect(guest.locator("#game")).toHaveAttribute("data-controlled-id", "");
    await expect(guest.locator("#notice")).toContainText("Your player seat could not be restored");
    const guestPanel = guest.locator("#friends-panel");
    const playNext = guestPanel.getByRole("button", { name: "Play next", exact: true });
    await expect(playNext).toBeVisible();
    await playNext.click();
    await expect(guestPanel.locator("summary")).toContainText("Queued");
    await expect(guest.locator("#game")).toHaveAttribute("data-spectator", "true");
    await expect(guest.locator("#game")).toHaveAttribute("data-controlled-id", "");
    expect(errors).toEqual([]);
  } finally {
    await Promise.all([host, guest, viewer].map((page) => page.close()));
  }
});

test("Play next holds a spectator through a vacancy and seats them at the next actual match", async ({
  browser,
}, info) => {
  test.setTimeout(300_000);
  const { Client } = await import("@colyseus/sdk");
  const { BUILD, PROTOCOL } = await import("../protocol");
  const client = new Client(process.env.CRYPTBALL_TEST_SERVER ?? "http://127.0.0.1:2568");
  const shared = { build: BUILD, protocol: PROTOCOL };
  const rooms: import("@colyseus/sdk").Room[] = [];
  const viewer = await browser.newPage();
  const errors: string[] = [];
  viewer.on("pageerror", (error) => errors.push(error.message));
  try {
    const first = await client.create("friends", {
      ...shared,
      name: "Mike",
      foundingKey: crypto.randomUUID(),
    });
    rooms.push(first);
    const directory = new Promise<
      import("../friends-protocol").FriendsDirectory
    >((resolve) => first.onMessage("directory", resolve));
    first.send("refresh");
    const { groupKey } = await directory;
    const second = await client.joinOrCreate("friends", {
      ...shared,
      name: "Jeff",
      groupKey,
    });
    rooms.push(second);
    second.onMessage("directory", () => {});
    async function seat(directoryRoom: import("@colyseus/sdk").Room) {
      const reservation = new Promise<
        Parameters<typeof client.consumeSeatReservation>[0]
      >((resolve) => {
        directoryRoom.onMessage("court-reservation", (reply) =>
          resolve(reply.reservation),
        );
      });
      directoryRoom.send("court", {
        requestId: crypto.randomUUID(),
        sportId: "cryptball",
        intent: "play",
      });
      const room = await client.consumeSeatReservation(await reservation);
      rooms.push(room);
      room.onMessage("snapshot", () => {});
      return room;
    }
    const mike = await seat(first);
    let epoch = 0;
    mike.onMessage("lobby", (lobby: import("../protocol").Lobby) => {
      epoch = lobby.epoch;
    });
    const jeff = await seat(second);
    jeff.onMessage("lobby", () => {});
    mike.send("start");
    await viewer.goto(
      "/games/cryptball/?group=" + encodeURIComponent(groupKey),
    );
    await identify(viewer, "Jo");
    await viewer
      .locator("#overlay .friends-sport")
      .filter({
        has: viewer.getByRole("heading", { name: "Cryptball", exact: true }),
      })
      .getByRole("button", { name: "Watch", exact: true })
      .click();
    await expect(viewer.locator("#game")).toHaveAttribute(
      "data-tick",
      /^[1-9]\d*$/,
    );
    await viewer.locator("#friends-panel summary").click();
    await viewer
      .locator("#friends-panel")
      .getByRole("button", { name: "Play next", exact: true })
      .click();
    await expect(viewer.locator("#friends-panel")).toContainText(
      "Queued for next match",
    );
    await jeff.leave();
    await expect(viewer.locator("#game")).toHaveAttribute(
      "data-spectator",
      "true",
    );
    await expect(viewer.locator("#game")).toHaveAttribute(
      "data-controlled-id",
      "",
    );
    const result = viewer.locator("#overlay");
    await expect(result).toContainText("Jeff", { timeout: 245_000 });
    await expect(result).toContainText("Mike");
    await viewer.screenshot({ path: info.outputPath("team-victory-watcher.png") });
    mike.send("rematch");
    await expect
      .poll(() => epoch, { timeout: 245_000, intervals: [500] })
      .toBe(2);
    await expect(viewer.locator("#game")).toHaveAttribute(
      "data-controlled-id",
      /^player-\d$/,
      { timeout: 15000 },
    );
    await expect(viewer.locator("#game")).toHaveAttribute(
      "data-spectator",
      "false",
    );
    expect(errors).toEqual([]);
  } finally {
    await viewer.close();
    await Promise.allSettled(rooms.map((room) => room.leave()));
  }
});

test("a failed court connection keeps the original seat, then a successful switch releases it", async ({
  browser,
}) => {
  const mike = await browser.newPage();
  const jeff = await browser.newPage();
  let refuseNextUpgrade = false;
  let refused = 0;
  // Register before navigation so the SDK captures the routed WebSocket.
  await mike.routeWebSocket(
    (url) => url.port === "2568",
    (socket) => {
      if (refuseNextUpgrade) {
        refuseNextUpgrade = false;
        refused++;
        socket.close({ code: 1008, reason: "Fixture refused first upgrade" });
      } else socket.connectToServer();
    },
  );
  try {
    await mike.goto("/games/cryptball/");
    await mike
      .getByRole("button", { name: "Play online", exact: true })
      .click();
    await mike.getByRole("button", { name: "Play with friends" }).click();
    await identify(mike, "Mike");
    await mike
      .getByRole("button", { name: "Play Crypt Dodge", exact: true })
      .click();
    await expect(mike.locator(".lobby-roster")).toContainText("Mike");
    const dodgeLink = mike.url();
    await jeff.goto(dodgeLink);
    await identify(jeff, "Jeff");
    await jeff.getByRole("button", { name: "Leave", exact: true }).click();
    await expect(jeff).not.toHaveURL(/court=/);
    await jeff
      .getByRole("button", { name: "Play Cryptkick", exact: true })
      .click();
    await expect(jeff.locator(".lobby-roster")).toContainText("Jeff");
    refuseNextUpgrade = true;
    const panel = mike.locator("#friends-panel");
    await panel.locator("summary").click();
    const switchButton = panel
      .locator(".friends-sport")
      .filter({
        has: mike.getByRole("heading", { name: "Cryptkick", exact: true }),
      })
      .getByRole("button", { name: "Join court", exact: true });
    await switchButton.click();
    await expect.poll(() => refused).toBe(1);
    await expect(mike).toHaveURL(dodgeLink);
    await expect(mike.locator(".lobby-roster")).toContainText("Mike");
    await expect(jeff.locator(".lobby-roster")).not.toContainText("Mike");
    await switchButton.click();
    await expect(jeff.locator(".lobby-roster")).toContainText("Mike");
    await expect(mike).toHaveURL(jeff.url());
    await expect(mike.locator(".lobby-roster")).toContainText("Jeff (host)");
    await expect(mike.getByRole("heading", { name: "Waiting for Jeff to start" })).toBeVisible();
    await expect(mike.getByRole("button", { name: "Start match", exact: true })).toHaveCount(0);
    await expect(
      jeff.getByRole("button", { name: "Start match", exact: true }),
    ).toBeVisible();
  } finally {
    await Promise.all([mike.close(), jeff.close()]);
  }
});

test("Snowball friends keep their appearance and get independent player and spectator cameras", async ({ browser }) => {
  const host = await browser.newPage({ permissions: ["clipboard-read", "clipboard-write"] });
  const guest = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const viewer = await browser.newPage({ viewport: { width: 390, height: 844 } });
  let viewerSocket: import("@playwright/test").WebSocketRoute | undefined;
  await viewer.routeWebSocket(url => url.port === "2568", socket => {
    socket.connectToServer();
    viewerSocket = socket;
  });
  await viewer.addInitScript(() => {
    if (!localStorage.getItem("cryptball-preferences"))
      localStorage.setItem("cryptball-preferences", JSON.stringify({ renderer: "three", snowballCamera: "Cinematic" }));
  });
  const editor = (page: Page) => page.getByRole("group", { name: "Character selection" });
  const snowball = (page: Page) => page.locator("#overlay .friends-sport").filter({
    has: page.getByRole("heading", { name: "Snowball Fight", exact: true }),
  });

  try {
    await host.goto("/games/cryptball/?sport=snowball");
    await host.getByRole("button", { name: "Play online", exact: true }).click();
    await host.getByRole("button", { name: "Play with friends", exact: true }).click();
    await expect(editor(host)).toBeVisible();
    await editor(host).getByRole("button", { name: "Next character" }).click();
    await expect(editor(host).getByRole("combobox", { name: "Uniform color" })).toHaveCount(0);
    await identify(host, "Cedar");
    await host.getByRole("button", { name: "Copy lobby link", exact: true }).click();
    const link = await host.evaluate(() => navigator.clipboard.readText());
    await snowball(host).getByRole("button", { name: "New Battle Royale court", exact: true }).click();
    await expect(editor(host)).toContainText("Lantern Keeper");
    await expect(editor(host).locator("img")).toHaveAttribute("src", /keeper-ivory\.png$/);

    await host.getByRole("button", { name: "Copy court link", exact: true }).click();
    const courtLink = await host.evaluate(() => navigator.clipboard.readText());
    expect(new URL(courtLink).searchParams.get("court")).toBeTruthy();
    expect(new URL(courtLink).searchParams.get("sport")).toBe("snowball");
    expect(courtLink).toBe(host.url());
    await guest.goto(courtLink);
    await expect(guest.getByRole("button", { name: "Join court", exact: true })).toBeVisible();
    // The invite shows the winter yard and character choice, not the default arena.
    await expect(guest.locator("#overlay")).toHaveClass(/snowball-invite/);
    await expect(editor(guest)).toBeVisible();
    await identify(guest, "Aspen");
    await expect(editor(guest)).toBeVisible();
    await expect(host.locator(".lobby-roster")).toContainText("Aspen");
    await expect(guest).toHaveURL(courtLink);
    await editor(guest).getByRole("button", { name: "Previous character" }).click();
    await expect(editor(guest)).toContainText("Pirate Captain");

    const expiredLink = new URL(link);
    expiredLink.searchParams.set("court", "closed-court");
    await viewer.goto(expiredLink.href);
    await identify(viewer, "Birch");
    await expect(viewer.locator("#notice")).toContainText("invited court has closed");
    await expect(viewer).toHaveURL(link);
    await snowball(viewer).getByRole("button", { name: "Watch", exact: true }).click();
    await expect(viewer.locator("#game")).toHaveAttribute("data-spectator", "true");
    await expect(editor(viewer)).toHaveCount(0);
    await expect(editor(host)).toContainText("Lantern Keeper");

    for (const player of [host, guest])
      await player.getByRole("button", { name: "Ready", exact: true }).click();
    await expect(guest.getByRole("heading", { name: "Waiting for Cedar to start" })).toBeVisible();
    await expect(guest.getByRole("button", { name: "Start match", exact: true })).toHaveCount(0);
    await host.getByRole("button", { name: "Start match", exact: true }).click();
    for (const page of [host, guest, viewer]) {
      await expect(page.locator("#game")).toHaveAttribute("data-sport", "snowball");
      await expect(page.locator("canvas:not([data-diorama])")).toHaveAttribute("data-rendered-players", "2", { timeout: 20000 });
    }
    await expect(host.locator("canvas:not([data-diorama])")).toHaveAttribute("data-camera-mode", "overview");
    await expect(guest.locator("canvas:not([data-diorama])")).toHaveAttribute("data-camera-mode", "follow");
    await expect(viewer.locator("canvas:not([data-diorama])")).toHaveAttribute("data-camera-mode", "overview");
    await expect(viewer.locator("#touch-cues")).toBeHidden();
    await expect(host.locator("#move-hud")).toBeVisible();
    await expect(viewer.locator("#move-hud")).toBeHidden();
    const viewerCourt = viewer.locator("canvas:not([data-diorama])");
    await expect(viewerCourt).toHaveAttribute("data-camera-preset", "Cinematic");
    await viewer.getByRole("button", { name: "Pause game" }).click();
    await expect(viewer.getByRole("heading", { name: "Watching paused" })).toBeVisible();
    await viewer.getByRole("button", { name: "Camera: Cinematic", exact: true }).click();
    await expect(viewerCourt).toHaveAttribute("data-camera-preset", "Isometric");
    await expect(viewerCourt).toHaveAttribute("data-camera-mode", "overview");
    await expect(host.locator("canvas:not([data-diorama])")).toHaveAttribute("data-camera-preset", "Standard");
    await viewer.getByRole("button", { name: "Return to play", exact: true }).click();
    await expect(viewerCourt).toHaveAttribute("data-camera-preset", "Isometric");

    await guest.getByRole("button", { name: "Pause game" }).click();
    await expect(guest.locator("canvas:not([data-diorama])")).toHaveAttribute("data-camera-mode", "overview");
    await guest.getByRole("button", { name: "Return to play", exact: true }).click();
    await expect(guest.locator("canvas:not([data-diorama])")).toHaveAttribute("data-camera-mode", "follow");
    await viewer.getByRole("button", { name: "Pause game" }).click();
    await viewer.getByRole("button", { name: "Adjust camera", exact: true }).click();
    const rotation = viewer.getByRole("slider", { name: "Rotate" });
    await rotation.press("End");
    await expect(viewerCourt).toHaveAttribute("data-camera-preset", "Custom");
    await viewerSocket!.close({ code: 4001, reason: "Connection too slow" });
    await expect(rotation).toHaveCount(0);
    expect(await viewer.evaluate(() => JSON.parse(localStorage.getItem("cryptball-preferences")!)))
      .not.toHaveProperty("snowballCustomCamera");
  } finally {
    await Promise.all([host, guest, viewer].map(page => page.close()));
  }
});

test("Snowball honors a preferred side before quick matchmaking and friends court creation", async ({ browser }) => {
  const quick = await browser.newPage();
  const friends = await browser.newPage();
  try {
    for (const page of [quick, friends]) {
      await page.goto("/games/cryptball/?sport=snowball");
      await page.getByRole("button", { name: "Play online", exact: true }).click();
      await page.getByRole("button", { name: "Teams", exact: true }).click();
      await page.getByRole("button", { name: page === quick ? "Find a match" : "Play with friends", exact: true }).click();
      const preference = page.getByRole("combobox", { name: "Preferred team side" });
      await expect(preference).toHaveValue("");
      await preference.selectOption({ label: "Foxes" });
      await expect(page.locator(".snow-character-portrait")).toHaveAttribute("src", /-ember\.png$/);
      await identify(page, page === quick ? "Aspen" : "Frost");
      if (page === friends) {
        await expect(preference).toHaveValue("1");
        await page.getByRole("button", { name: "New Teams court" }).click();
      }
      await expect(page.getByRole("combobox", { name: "Side", exact: true })).toHaveValue("1");
      await expect(page.locator(".lobby-roster > div").last()).toContainText(page === quick ? "Aspen" : "Frost");
    }
  } finally {
    await Promise.all([quick.close(), friends.close()]);
  }
});

test("a friends link starts Snowball Teams 2v2 and queues a late friend despite open spots", async ({ browser }, info) => {
  const [host, ...guests] = await Promise.all(Array.from({ length: 4 }, (_, i) =>
    browser.newPage(i === 0 ? { permissions: ["clipboard-read", "clipboard-write"] } : {})));
  const viewer = await browser.newPage({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 844, height: 390 },
  });
  const snowball = (page: Page) => page.locator("#overlay .friends-sport").filter({
    has: page.getByRole("heading", { name: "Snowball Fight", exact: true }),
  });

  try {
    await host.goto("/games/cryptball/?sport=snowball");
    await host.getByRole("button", { name: "Play online", exact: true }).click();
    await host.getByRole("button", { name: "Play with friends", exact: true }).click();
    await identify(host, "Cedar");
    await host.getByRole("button", { name: "Copy lobby link", exact: true }).click();
    const invite = await host.evaluate(() => navigator.clipboard.readText());
    await snowball(host).getByRole("button", { name: "New Teams court", exact: true }).click();

    const start = host.getByRole("button", { name: "Start match", exact: true });
    const names = ["Aspen", "Birch", "Fir"];
    for (const [index, guest] of guests.entries()) {
      await guest.goto(invite);
      await identify(guest, names[index]!);
      await snowball(guest).getByRole("button", { name: "Join court", exact: true }).click();
      await expect(host.locator(".lobby-roster p")).toHaveCount(index + 2);
      await expect(start).toHaveCount(0);
    }
    const ready = (page: Page) => page.getByRole("button", { name: "Ready", exact: true });
    for (const player of [host, ...guests.slice(0, -1)]) await ready(player).click();
    await expect(start).toHaveCount(0);
    await ready(guests.at(-1)!).click();
    await start.click();

    for (const player of [host, ...guests]) {
      await expect(player.locator("canvas:not([data-diorama])")).toHaveAttribute("data-rendered-players", "4", { timeout: 20000 });
      await expect(player.locator("#game")).toHaveAttribute("data-dodge-lives", "3,3,3,3");
    }

    await viewer.goto(invite);
    await identify(viewer, "Maple");
    const court = snowball(viewer).locator(".friends-court");
    await expect(court).toContainText("4/8 players");
    await expect(court).toContainText("In play");
    await expect(court.getByRole("button", { name: "Join court", exact: true })).toHaveCount(0);
    await court.getByRole("button", { name: "Play next", exact: true }).click();
    await expect(viewer.locator("#game")).toHaveAttribute("data-sport", "snowball-teams");
    await expect(viewer.locator("#game")).toHaveAttribute("data-spectator", "true");
    await expect(viewer.locator("#game")).toHaveAttribute("data-controlled-id", "");
    await expect(viewer.locator("canvas:not([data-diorama])")).toHaveAttribute("data-rendered-players", "4", { timeout: 20_000 });
    await expect(viewer.locator("#friends-panel summary")).toContainText("#1 in line");
    await expect(viewer.locator("#overlay")).toBeHidden({ timeout: 20_000 });
    await expect(viewer.locator("#clock")).not.toHaveText("1:30");
    await expect(viewer.locator("#touch-cues")).toBeHidden();
    await captureSpectatorEvidence(viewer, info, "09-teams-2v2-late-watcher-phone.png");
  } finally {
    await Promise.all([host, ...guests, viewer].map(page => page.close()));
  }
});

test("twelve Snowball friends see the live queue and a browser watcher takes the next turn", async ({ browser }, info) => {
  test.setTimeout(180_000);
  const { Client } = await import("@colyseus/sdk");
  const { BUILD, PROTOCOL } = await import("../protocol");
  const client = new Client(process.env.CRYPTBALL_TEST_SERVER ?? "http://127.0.0.1:2568");
  const identity = { build: BUILD, protocol: PROTOCOL };
  const rooms: import("@colyseus/sdk").Room[] = [];
  const host = await browser.newPage();
  const viewer = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await viewer.addInitScript(() => {
    if (!localStorage.getItem("cryptball-preferences"))
      localStorage.setItem("cryptball-preferences", JSON.stringify({ renderer: "three", snowballCamera: "Cinematic" }));
  });
  const stallWatcherFrame = async (state: "live" | "paused") => {
    const stallMs = 250;
    const timing = await viewer.evaluate(stallMs => new Promise<{ stallMs: number; frameGapMs: number }>(resolve => {
      requestAnimationFrame(before => {
        const start = performance.now();
        let end = start;
        // Block this callback once so the browser delivers the gap on its native clock.
        while (end - start < stallMs) end = performance.now();
        requestAnimationFrame(after => resolve({ stallMs: end - start, frameGapMs: after - before }));
      });
    }), stallMs);
    await info.attach(`watcher-${state}-frame-gap.json`, {
      body: JSON.stringify(timing),
      contentType: "application/json",
    });
    // Allow for the browser's frame timestamp granularity.
    expect(timing.frameGapMs, `${state} watcher native frame gap`).toBeGreaterThanOrEqual(stallMs - 10);
  };
  const errors: string[] = [];
  for (const page of [host, viewer]) page.on("pageerror", error => errors.push(error.message));
  const capture = (page: Page, filename: string) => captureSpectatorEvidence(page, info, filename);
  const snowball = (page: Page) => page.locator("#overlay .friends-sport").filter({
    has: page.getByRole("heading", { name: "Snowball Fight", exact: true }),
  });
  const game = viewer.locator("#game");
  const panel = viewer.locator("#friends-panel");
  const summary = panel.locator("summary");
  const results = viewer.locator('#overlay[aria-label="Match results"]');

  try {
    const founding = await client.create("friends", {
      ...identity,
      name: "Aspen",
      foundingKey: crypto.randomUUID(),
    });
    rooms.push(founding);
    let directory: FriendsDirectory | undefined;
    founding.onMessage("directory", value => { directory = value; });
    founding.send("refresh");
    await expect.poll(() => directory?.groupKey).toBeTruthy();
    const groupKey = directory!.groupKey;
    const invite = `/games/cryptball/?group=${encodeURIComponent(groupKey)}`;
    await host.goto(invite);
    await identify(host, "Cedar");
    await snowball(host).getByRole("button", { name: "New Battle Royale court", exact: true }).click();
    await expect.poll(() => directory?.courts[0]?.courtId).toBeTruthy();
    const courtId = directory!.courts[0]!.courtId;

    async function joinPeer(name: string, intent: "play" | "watch", useFounding = false) {
      const member = useFounding ? founding : await client.joinOrCreate("friends", {
        ...identity, name, groupKey,
      });
      if (!useFounding) {
        rooms.push(member);
        member.onMessage("directory", () => {});
      }
      const reservation = new Promise<Parameters<typeof client.consumeSeatReservation>[0]>((resolve, reject) => {
        member.onMessage("court-reservation", (reply) => resolve(reply.reservation));
        member.onMessage("directory-error", (reply) => reject(Error(reply.message)));
      });
      member.send("court", { requestId: crypto.randomUUID(), sportId: "snowball", courtId, intent });
      const court = await client.consumeSeatReservation(await reservation);
      rooms.push(court);
      court.onMessage("*", () => {});
      return court;
    }

    const aspen = await joinPeer("Aspen", "play", true);
    let lobby: Lobby | undefined;
    aspen.onMessage("lobby", value => { lobby = value; });
    const field = [aspen];
    for (const name of ["Birch", "Fir", "Holly", "Juniper", "Larch", "Pine"])
      field.push(await joinPeer(name, "play"));
    const rowan = await joinPeer("Rowan", "play");
    const spruce = await joinPeer("Spruce", "play");
    await joinPeer("Willow", "watch");

    const setup = host.locator(".snowball-lobby .court-watchers");
    await expect(setup).toContainText("3 watching");
    await expect(setup.getByRole("listitem")).toHaveText([
      /Rowan.*Queued #1/, /Spruce.*Queued #2/, /Willow.*Watching/,
    ]);
    await expect.poll(() => lobby?.queue).toEqual([rowan.sessionId, spruce.sessionId]);
    await capture(host, "01-setup-desktop.png");

    await viewer.goto(invite);
    await identify(viewer, "Maple");
    const next = snowball(viewer).getByRole("button", { name: "Play next", exact: true });
    await expect(next).toBeEnabled();
    await capture(viewer, "02-full-lineup-directory-phone.png");

    for (const player of field) player.send("ready");
    await host.getByRole("button", { name: "Ready", exact: true }).click();
    await expect(host.locator("#game")).toHaveAttribute("data-phase", "play", { timeout: 20_000 });
    await expect(host.locator("#overlay")).toBeHidden({ timeout: 20_000 });
    await expect(snowball(viewer).locator(".friends-court")).toContainText("In play");
    await snowball(viewer).getByRole("button", { name: "Play Battle Royale", exact: true }).click();
    await expect(game).toHaveAttribute("data-phase", "play", { timeout: 20_000 });
    await expect(game).toHaveAttribute("data-spectator", "true");
    await expect(game).toHaveAttribute("data-controlled-id", "");
    await expect(viewer.locator("#touch-cues")).toBeHidden();
    await expect(viewer.locator("canvas:not([data-diorama])")).toHaveAttribute("data-rendered-players", "8");
    await expect(viewer.locator("canvas:not([data-diorama])")).toHaveAttribute("data-snowball-local", "");
    await expect(viewer.locator("#opening-controls")).toBeHidden();
    await expect(viewer.locator("#overlay")).toBeHidden({ timeout: 20_000 });
    // A visible watcher has no local input to catch up after a long frame.
    await stallWatcherFrame("live");
    await expect(viewer.locator("#overlay")).toBeHidden();
    // The tick checks that live snapshots still arrive after the gap.
    const tickAfterGap = Number(await game.getAttribute("data-tick"));
    await expect.poll(async () => Number(await game.getAttribute("data-tick"))).toBeGreaterThan(tickAfterGap);
    await expect(summary).toContainText("4 watching");
    await expect(summary).toContainText("#3 in line");
    await capture(viewer, "03-live-collapsed-phone.png");

    await summary.click();
    const liveRoster = panel.locator(".court-watchers");
    await expect(liveRoster.getByRole("listitem")).toHaveText([
      /Rowan.*Queued #1/, /Spruce.*Queued #2/, /Maple.*Queued #3/, /Willow.*Watching/,
    ]);
    await capture(viewer, "04-live-expanded-phone.png");

    await panel.getByRole("button", { name: "Leave queue", exact: true }).click();
    await expect(summary).toContainText("Watching");
    await expect(summary).not.toContainText("in line");
    await expect.poll(() => lobby?.queue).toEqual([rowan.sessionId, spruce.sessionId]);
    await expect(game).toHaveAttribute("data-spectator", "true");
    await panel.getByRole("button", { name: "Play next", exact: true }).click();
    await expect(summary).toContainText("#3 in line");
    const hostSummary = host.locator("#friends-panel summary");
    await expect(hostSummary).toContainText("4 watching");
    await capture(host, "05-live-player-desktop.png");

    const court = viewer.locator("#stage > canvas:not([data-diorama])");
    await expect(court).toHaveAttribute("data-camera-preset", "Cinematic");
    await summary.click();
    await viewer.getByRole("button", { name: "Pause game" }).click();
    await stallWatcherFrame("paused");
    await expect(viewer.getByRole("heading", { name: "Watching paused" })).toBeVisible();
    await viewer.getByRole("button", { name: "Adjust camera", exact: true }).click();
    const tilt = viewer.getByRole("slider", { name: "Tilt" });
    await tilt.press("End");
    await expect(court).toHaveAttribute("data-camera-preset", "Custom");
    await expect(results).toBeVisible({ timeout: 105_000 });
    await expect(tilt).toHaveCount(0);
    await expect(court).toHaveAttribute("data-camera-preset", "Cinematic");
    expect(await viewer.evaluate(() => JSON.parse(localStorage.getItem("cryptball-preferences")!)))
      .not.toHaveProperty("snowballCustomCamera");
    const resultRoster = results.locator(".victory-live");
    await expect(resultRoster).toContainText("4 watching");
    await expect(resultRoster.getByRole("listitem").filter({ hasText: "Maple" })).toContainText("Queued #3");
    await expect(resultRoster.getByRole("listitem").filter({ hasText: "Willow" })).toContainText("Watching");
    await capture(viewer, "06-results-phone.png");
    await resultRoster.getByRole("listitem").filter({ hasText: "Willow" }).scrollIntoViewIfNeeded();
    await capture(viewer, "06b-results-queue-phone.png");
    await viewer.setViewportSize({ width: 1280, height: 800 });
    await results.locator(".victory-scroll").evaluate(element => { element.scrollTop = 0; });
    await capture(viewer, "07-results-desktop.png");

    await results.getByRole("button", { name: "Leave queue", exact: true }).click();
    const resultPlayNext = results.getByRole("button", { name: "Play next", exact: true });
    await expect(resultPlayNext).toBeEnabled();
    await resultPlayNext.click();
    await expect(resultRoster.getByRole("listitem").filter({ hasText: "Maple" })).toContainText("Queued #3");
    await host.getByRole("button", { name: "Play again", exact: true }).click();
    for (const player of field) player.send("rematch");
    await expect.poll(() => lobby?.epoch, { timeout: 20_000 }).toBe(2);
    await expect(game).toHaveAttribute("data-spectator", "false");
    await expect(game).toHaveAttribute("data-controlled-id", /^player-\d$/);
    await viewer.getByRole("button", { name: "Return to play", exact: true }).click();
    await expect(game).toHaveAttribute("data-phase", "play", { timeout: 20_000 });
    await expect(viewer.locator("#overlay")).toBeHidden({ timeout: 20_000 });
    await expect(summary).toContainText("4 watching");
    await expect(summary).not.toContainText("in line");
    await capture(viewer, "08-promoted-player-desktop.png");

    await viewer.bringToFront();
    await viewer.keyboard.down("c");
    try {
      await expect(game).toHaveAttribute("data-controlled-action", "duck");
    } finally {
      await viewer.keyboard.up("c");
    }
    expect(errors).toEqual([]);
  } finally {
    await Promise.all([host.close(), viewer.close()]);
    await Promise.allSettled(rooms.reverse().map(room => room.leave()));
  }
});

test("a fresh Snowball watcher reload reclaims a full court spot at the end of the queue", async ({ browser }) => {
  const { Client } = await import("@colyseus/sdk");
  const { BUILD, PROTOCOL } = await import("../protocol");
  const client = new Client(process.env.CRYPTBALL_TEST_SERVER ?? "http://127.0.0.1:2568");
  const identity = { build: BUILD, protocol: PROTOCOL };
  const connections: import("@colyseus/sdk").Room[] = [];
  const viewer = await browser.newPage();
  const summary = viewer.locator("#friends-panel summary");
  try {
    const founder = await client.create("friends", { ...identity, name: "Cedar", foundingKey: crypto.randomUUID() });
    connections.push(founder);
    let directory: FriendsDirectory | undefined;
    founder.onMessage("directory", value => { directory = value; });
    founder.send("refresh");
    await expect.poll(() => directory?.groupKey).toBeTruthy();
    const groupKey = directory!.groupKey;
    async function joinCourt(member: import("@colyseus/sdk").Room, intent: "play" | "queue", courtId?: string) {
      const reservation = new Promise<Parameters<typeof client.consumeSeatReservation>[0]>((resolve, reject) => {
        member.onMessage("court-reservation", reply => resolve(reply.reservation));
        member.onMessage("directory-error", reply => reject(Error(reply.message)));
      });
      member.send("court", { requestId: crypto.randomUUID(), sportId: "snowball", courtId, intent });
      const court = await client.consumeSeatReservation(await reservation);
      connections.push(court);
      court.onMessage("*", () => {});
      return court;
    }
    async function joinGroup(name: string) {
      const member = await client.joinOrCreate("friends", { ...identity, groupKey, name });
      connections.push(member);
      member.onMessage("*", () => {});
      return member;
    }
    const first = await joinCourt(founder, "play");
    const second = await joinCourt(await joinGroup("Aspen"), "play", first.roomId);
    first.send("ready");
    second.send("ready");
    await expect.poll(async () => {
      first.send("start");
      return directory?.courts[0]?.phase;
    }).toMatch(/countdown|playing/);

    await viewer.goto(`/games/cryptball/?group=${encodeURIComponent(groupKey)}`);
    await identify(viewer, "Maple");
    await viewer.getByRole("button", { name: "Play next", exact: true }).click();
    await expect(summary).toContainText("#1 in line");
    for (const name of ["Birch", "Fir", "Holly", "Juniper", "Larch", "Pine", "Rowan"])
      await joinCourt(await joinGroup(name), "queue", first.roomId);
    await expect(summary).toContainText("8 watching");

    await viewer.evaluate(() => {
      for (const key of Object.keys(sessionStorage))
        if (key.startsWith("cryptball-reconnect:") && key.includes(":room:")) sessionStorage.removeItem(key);
    });
    await viewer.reload();
    await expect(viewer.locator("#notice")).toContainText("Waiting for your old connection to release the viewing spot");
    await expect(summary).toContainText("#8 in line", { timeout: 25_000 });
    await expect(viewer.locator("#game")).toHaveAttribute("data-controlled-id", "");
    await expect(summary).toContainText("8 watching");
  } finally {
    await viewer.close();
    await Promise.allSettled(connections.reverse().map(room => room.leave()));
  }
});
