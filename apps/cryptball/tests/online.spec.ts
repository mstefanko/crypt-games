import { expect, test, type Page } from "@playwright/test";
import { Client, type Room } from "@colyseus/sdk";

async function enterName(page: Page, name = "Guest") {
  await page.getByLabel("Player name", { exact: true }).fill(name);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
}

async function chooseOnline(page: Page, choice: "Find a match" | "Play with friends", name = "Guest") {
  await page.getByRole("button", {name:"Play online",exact:true}).click();
  await page.getByRole("button", {name:choice,exact:true}).click();
  await enterName(page, name);
}

test("two humans start with bots; menu and reload preserve the running match", async ({
  browser,
}) => {
  const contexts = await Promise.all([
    browser.newContext({
      permissions: ["clipboard-read", "clipboard-write"],
      hasTouch: true, isMobile: true,
      viewport: { width: 844, height: 390 }, screen: { width: 844, height: 390 },
    }),
    browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] }),
  ]);
  const pages = await Promise.all(contexts.map((c) => c.newPage()));
  const errors: string[] = [];
  for (const page of pages) page.on("pageerror", (e) => errors.push(e.message));
  try {
    for (const page of pages) {
      await page.goto("http://127.0.0.1:4226/games/cryptball/");
      await chooseOnline(page, "Find a match");
      await expect(
        page.getByRole("heading", { name: "The next match" }),
      ).toBeVisible();
    }
    await expect(
      pages[0].getByRole("button", { name: "Start with bots" }),
    ).toBeVisible();
    await pages[0].getByRole("button", { name: "Start with bots" }).click();
    const opening = pages[0].locator('#game[data-opening="true"]');
    await expect(opening.locator("#opening-countdown")).toBeVisible();
    await expect(opening.locator("#opening-you")).toBeVisible();
    await expect(opening.locator("#move-hud")).toBeHidden();
    await expect(opening.locator("canvas:not([data-diorama])")).toHaveAttribute("data-snowball-local", "");
    for (const page of pages)
      await enterOnlineCourt(page, "cryptball", "Cryptball");
    await enterOnlineCourt(pages[0], "cryptball", "Cryptball");
    await pages[0].keyboard.down("KeyD");
    await pages[0].waitForTimeout(500);
    await pages[0].keyboard.up("KeyD");
    await enterOnlineCourt(pages[0], "cryptball", "Cryptball");
    await pages[0].keyboard.press("Escape");
    await expect(
      pages[0].getByRole("heading", { name: "Computer covering" }),
    ).toBeVisible();
    await expect(pages[0].locator("#move-hud")).toBeHidden();
    await expect(pages[0].locator("#overlay summary").filter({ hasText: /moves/i })).toBeVisible();
    const timeBefore = await pages[1].locator("#clock").textContent();
    await expect(pages[1].locator("#clock")).not.toHaveText(timeBefore!);
    await pages[0].getByRole("button", { name: "Return to play" }).click();
    await expect(pages[0].locator("#overlay")).toBeHidden();
    await expect(pages[0].locator("#move-hud")).toBeVisible();
    await pages[0].evaluate(async () => {
      if (document.fullscreenElement) await document.exitFullscreen();
    });
    await pages[0].setViewportSize({ width: 390, height: 844 });
    await expect(pages[0].getByRole("dialog", { name: "Rotate to play" })).toBeVisible();
    const clockDuringRotation = await pages[1].locator("#clock").textContent();
    await expect(pages[1].locator("#clock")).not.toHaveText(clockDuringRotation!);
    await pages[0].getByRole("button", { name: "Continue in portrait" }).tap();
    await expect(pages[0].getByRole("heading", { name: "Computer covering" })).toBeVisible();
    await pages[0].getByRole("button", { name: "Return to play" }).tap();
    await enterOnlineCourt(pages[0], "cryptball", "Cryptball");
    await pages[1].reload();
    await chooseOnline(pages[1], "Find a match");
    await enterOnlineCourt(pages[1], "cryptball", "Cryptball");
    await expect(pages[1].locator("#clock")).not.toHaveText("1:30");
    await pages[0].screenshot({
      path: ".local-game-tests/cryptball-online-menu-regression/online-court.png",
    });
    expect(errors).toEqual([]);
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
  }
});

test("four humans auto-start and a fifth enters the next waiting room", async ({
  browser,
}) => {
  const contexts = await Promise.all(
    Array.from({ length: 5 }, () => browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] })),
  );
  const pages = await Promise.all(contexts.map((c) => c.newPage()));
  const errors: string[] = [];
  for (const page of pages) page.on("pageerror", (e) => errors.push(e.message));
  try {
    for (const page of pages.slice(0, 4)) {
      await page.goto("http://127.0.0.1:4226/games/cryptball/");
      await chooseOnline(page, "Find a match");
    }
    // Concurrent software-rendered contexts can enter the local frame-debt
    // cover menu. The authoritative match must start and remain visible there.
    for (const page of pages.slice(0, 4))
      await expect(page.locator("#clock")).not.toHaveText("1:30", {
        timeout: 20000,
      });
    await pages[4].goto("http://127.0.0.1:4226/games/cryptball/");
    await chooseOnline(pages[4], "Find a match");
    await expect(
      pages[4].getByRole("heading", { name: "The next match" }),
    ).toBeVisible();
    await expect(
      pages[4].getByRole("button", { name: /Start with/ }),
    ).toHaveCount(0);
    if (
      !(await pages[0].getByRole("button", { name: "Leave match" }).isVisible())
    )
      await pages[0].keyboard.press("Escape");
    await pages[0].getByRole("button", { name: "Leave match" }).click();
    await expect(
      pages[0].getByRole("button", { name: "Play online", exact: true }),
    ).toBeVisible();
    const clock = await pages[1].locator("#clock").textContent();
    await expect(pages[1].locator("#clock")).not.toHaveText(clock!);
    expect(errors).toEqual([]);
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
  }
});

test("private four-player room auto-starts and a field-player reload rejoins play", async ({
  browser,
}) => {
  // Two rendered clients plus two real socket peers exercise all four seats.
  const contexts = await Promise.all([
    browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] }),
    browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] }),
  ]);
  const [creator, returning] = await Promise.all(
    contexts.map((c) => c.newPage()),
  );
  const peers: Room[] = [];
  const errors: string[] = [];
  for (const page of [creator, returning])
    page.on("pageerror", (e) => errors.push(e.message));
  try {
    // Create a legacy private court through its supported SDK route. The new
    // friends entry point creates a group, while old ?room= links still work.
    const { BUILD, PROTOCOL } = await import("../protocol");
    const legacy = await new Client("http://127.0.0.1:2568").create("cryptball", {
      build: BUILD, protocol: PROTOCOL, private: true, name: "First guest",
    });
    peers.push(legacy);
    legacy.onMessage("*", () => {});
    legacy.send("ready");
    const code = legacy.roomId;
    const url = `http://127.0.0.1:4226/games/cryptball/?room=${code}`;
    await creator.goto(url);
    await enterName(creator);
    async function joinPeer() {
      const room = await new Client("http://127.0.0.1:2568").joinById(code, {
        build: BUILD,
        protocol: PROTOCOL,
        name: "Field guest",
      });
      peers.push(room);
      room.onMessage("snapshot", () => {});
      room.onMessage("lobby", () => {});
      room.send("ready");
    }
    await returning.goto(url);
    await enterName(returning);
    await expect(
      returning.getByText("Guest · Ready", { exact: true }),
    ).toHaveCount(2, { timeout: 15000 });
    await expect(
      creator.getByRole("heading", { name: "The next match" }),
    ).toBeVisible();
    await returning.screenshot({
      path: ".local-game-tests/cryptball-online-menu-regression/private-returning-lobby.png",
    });
    await joinPeer(); // Fourth ready human starts the room automatically.
    for (const page of [creator, returning])
      await expect(page.locator("#clock")).not.toHaveText("1:30", {
        timeout: 20000,
      });
    await returning.reload();
    await enterName(returning);
    await expect(returning.locator("#clock")).not.toHaveText("1:30", {
      timeout: 20000,
    });
    await returning.screenshot({
      path: ".local-game-tests/cryptball-online-menu-regression/private-returning-rejoined.png",
    });
    expect(errors).toEqual([]);
  } finally {
    await Promise.allSettled(peers.map((peer) => peer.leave()));
    await Promise.all(contexts.map((context) => context.close()));
  }
});

async function enterOnlineCourt(page: Page, sportId: string, label: string) {
  await page.bringToFront();
  await expect(page.locator("#game")).toHaveAttribute("data-sport", sportId, {
    timeout: 20000,
  });
  // Concurrent contexts can enter the frame-debt pause during startup or reload.
  const paused = page.getByRole("heading", {
    name: sportId === "snowball-teams" ? "Play paused" : "Computer covering",
    exact: true,
  });
  await expect
    .poll(
      async () =>
        (await page.locator("#overlay").isHidden()) || (await paused.isVisible()),
      { timeout: 20000 },
    )
    .toBe(true);
  if (await paused.isVisible()) {
    const tick = await page.locator("#game").getAttribute("data-tick");
    expect(tick).not.toBeNull();
    // A paused client still receives advancing authority checkpoints.
    await expect(page.locator("#game")).not.toHaveAttribute("data-tick", tick!);
    await page
      .getByRole("button", { name: "Return to play", exact: true })
      .click();
  }
  await expect(page.locator("#overlay")).toBeHidden();
  await expect(page.locator("canvas:not([data-diorama])")).toHaveAttribute(
    "aria-label",
    `${label} court`,
  );
}

// A fake is shorter than a typical Playwright polling interval. Observe the
// actual pose transitions on each screen, including the confirmation window.
async function checkFake(actor: Page, peer: Page, trigger: () => Promise<void>) {
  const game = actor.locator("#game");
  await expect(game).toHaveAttribute("data-charging", "true");
  const id = (await game.getAttribute("data-controlled-id"))!;
  const observers = await Promise.all([actor, peer].map(page =>
    page.locator("canvas:not([data-diorama])").evaluateHandle((canvas, id) => {
      const sample = { starts: 0, active: false, keptBall: true };
      const observer = new MutationObserver(() => {
        const active = canvas.dataset.snowballFakes?.split(",").includes(id) ?? false;
        if (active && !sample.active) sample.starts++;
        sample.active = active;
        const balls = JSON.parse(canvas.dataset.ballPositions ?? "[]") as { holder: string | null }[];
        sample.keptBall &&= balls.some(b => b.holder === id);
      });
      observer.observe(canvas, { attributes: true, attributeFilter: ["data-snowball-fakes", "data-ball-positions"] });
      return { sample, observer };
    }, id),
  ));
  try {
    await trigger();
    await expect(game).toHaveAttribute("data-charging", "false");
    const tick = Number(await game.getAttribute("data-tick"));
    await expect.poll(async () => Number(await game.getAttribute("data-tick"))).toBeGreaterThan(tick + 15);
    for (const view of observers)
      expect(await view.evaluate(v => v.sample)).toEqual({ starts: 1, active: false, keptBall: true });
  } finally {
    await Promise.all(observers.map(view => view.evaluate(v => v.observer.disconnect())));
  }
}

for (const [sportId, label] of [
  ["cryptkick", "Cryptkick"],
  ["rift-volley", "Rift Volley"],
  ["cryptcheck", "Cryptcheck · Hockey"],
  ["crypt-dodge", "Crypt Dodge"],
  ["snowball", "Snowball Fight"],
  ["snowball-teams", "Snowball Fight · Teams"],
] as const) {
  test(`${label} private invitation hydrates the sport, starts a match, and reconnects on reload`, async ({
    browser, baseURL,
  }, info) => {
    const winter = sportId === "snowball" || sportId === "snowball-teams";
    const contexts = await Promise.all([
      browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] }),
      browser.newContext({ permissions: ["clipboard-read", "clipboard-write"], ...(winter && { hasTouch: true, isMobile: true, viewport: { width: 844, height: 390 } }) }),
    ]);
    const [creator, returning] = await Promise.all(
      contexts.map((context) => context.newPage()),
    );
    const errors: string[] = [];
    for (const page of [creator, returning])
      page.on("pageerror", (error) => errors.push(error.message));
    const fixtures: Room[] = [];
    const pauseHeading = sportId === "snowball-teams" ? "Play paused" : "Computer covering";
    let fixtureLobby: import("../protocol").Lobby | undefined;
    try {
      const { BUILD, PROTOCOL } = await import("../protocol");
      const sdk = new Client("http://127.0.0.1:2568");
      const fixture = await sdk.create("cryptball", {
        build: BUILD, protocol: PROTOCOL, private: true, sportId, name: "Fixture",
      });
      fixtures.push(fixture);
      fixture.onMessage("*", () => {});
      fixture.onMessage("lobby", lobby => { fixtureLobby = lobby; });
      fixture.send("ready");
      const url = new URL("/games/cryptball/", baseURL);
      url.searchParams.set("room", fixture.roomId);
      if (sportId === "snowball-teams") url.searchParams.set("renderer", "classic");
      const nextCharacter = creator.getByRole("button", { name: "Next character" });
      if (sportId === "snowball") {
        await creator.addInitScript(() => {
          if (!localStorage.getItem("cryptball-preferences")) {
            localStorage.setItem("cryptball-preferences", JSON.stringify({
              skin: "knight", avatarColor: "hornets", teamId: "owls",
            }));
          }
        });
      }
      await creator.goto(url.href);
      await enterName(creator, "Juniper");
      if (sportId === "snowball") {
        await expect(creator.getByRole("combobox", { name: "Uniform color" })).toHaveCount(0);
        await expect.poll(() => creator.evaluate(() =>
          JSON.parse(localStorage.getItem("cryptball-preferences")!).teamId,
        )).toBe("owls");
        await nextCharacter.evaluate(button => { button.setAttribute("data-focus-check", "original"); });
        await nextCharacter.focus();
      }
      if (winter) url.searchParams.set("sport", sportId);
      if (sportId === "snowball-teams") url.searchParams.set("renderer", "three");
      await returning.goto(url.href);
      if (sportId === "snowball") {
        await returning.setViewportSize({ width: 390, height: 844 });
        const name = returning.getByRole("textbox", { name: "Player name" });
        const previous = returning.getByRole("button", { name: "Previous character" });
        const selector = returning.getByRole("group", { name: "Character selection" });
        await name.fill("Frost");
        await name.press("ArrowLeft");
        await expect(selector).toContainText("Crypt Knight");
        await previous.tap();
        await expect(name).toHaveValue("Frost");
        await expect(selector).toContainText("Pirate Captain");
        await expect(returning.locator(".lobby-roster")).toHaveCount(0);
        await selector.locator("img").evaluate(async (portrait: HTMLImageElement) => {
          await portrait.decode();
          await new Promise(requestAnimationFrame);
        });
        await returning.screenshot({ path: info.outputPath("mobile-name.png") });
        await returning.setViewportSize({ width: 844, height: 390 });
        await returning.getByRole("button", { name: "Continue", exact: true }).tap();
      } else {
        await enterName(returning, "Frost");
      }
      if (sportId === "snowball") {
        await expect(creator.locator(".lobby-roster")).toContainText("Frost");
        await creator.bringToFront();
        await expect(nextCharacter).toBeFocused();
        await expect(nextCharacter).toHaveAttribute("data-focus-check", "original");
        await nextCharacter.press("Enter");
        await expect(creator.getByRole("group", { name: "Character selection" })).toContainText("Lantern Keeper");
        await expect(returning.getByRole("group", { name: "Character selection" })).toContainText("Pirate Captain");
        await expect.poll(() => fixtureLobby?.seats.find(seat => seat.name === "Juniper")).toMatchObject({
          skin: "keeper", avatarColor: "foxes",
        });
        await expect.poll(() => fixtureLobby?.seats.find(seat => seat.name === "Frost")).toMatchObject({
          skin: "captain", avatarColor: "owls",
        });
        await creator.screenshot({ path: info.outputPath("online-waiting.png") });
        await returning.screenshot({ path: info.outputPath("online-waiting-short.png") });
      }
      if (sportId === "snowball-teams") {
        const roster = creator.locator(".lobby-roster");
        const ready = (page: Page) => page.getByRole("button", { name: "Ready", exact: true });
        const startMatch = creator.getByRole("button", { name: "Start match", exact: true });
        const side = creator.getByRole("combobox", { name: "Side", exact: true });
        await expect(roster.locator("p")).toHaveCount(3);
        await expect(creator.getByText("Invite more players. Each side needs at least two.")).toBeVisible();
        await expect(startMatch).toHaveCount(0);
        await expect(side).toHaveValue("1");
        await side.selectOption("0");
        await expect.poll(() => fixtureLobby?.seats.find(s => s.name === "Juniper")?.team).toBe(0);
        await expect(creator.getByRole("group", { name: "Character selection" }).locator("img"))
          .toHaveAttribute("src", /-ivory\.png$/);

        const fourth = await sdk.joinById(fixture.roomId, {
          build: BUILD, protocol: PROTOCOL, sportId, preferredSide: 1, name: "Fourth player",
        });
        fixtures.push(fourth);
        fourth.onMessage("*", () => {});
        fourth.send("ready");
        await ready(creator).click();
        await ready(returning).click();
        await expect(creator.getByText("Use Side to make both teams the same size.")).toBeVisible();
        await expect(startMatch).toHaveCount(0);

        await side.selectOption("1");
        await expect(creator.getByText("Each player needs to choose Ready.")).toBeVisible();
        await expect(startMatch).toHaveCount(0);
        await ready(creator).click();
        await expect(roster.locator("p")).toHaveCount(4);
        await expect(roster).not.toContainText("Computer");
        await expect(creator.getByText("Start now or wait for more players.")).toBeVisible();
      }
      expect(new URL(await copyInvite(returning)).searchParams.get("sport")).toBe(sportId);
      if (sportId === "snowball")
        await returning.screenshot({ path: info.outputPath("online-waiting-short-actions.png") });
      if (winter)
        await expect(returning.getByRole("button", { name: "Ready ✓", exact: true })).toBeInViewport({ ratio: 1 });
      await creator.getByRole("button", { name: winter ? "Start match" : "Start with bots", exact: true }).click();
      if (winter) {
        await Promise.all([creator, returning].map(async (page, index) => {
          const opening = page.locator('#game[data-opening="true"]');
          await expect(opening.locator("#opening-countdown")).toHaveText(/^[123]$/);
          const guide = opening.locator("#opening-controls");
          await expect(guide).toHaveAttribute("data-device", index === 1 ? "touch" : "keyboard");
          await expect(guide).toBeVisible();
          await expect(guide.locator("li")).toHaveCount(3);
          await expect(guide.locator("kbd")).toHaveText(index === 1 ? ["Drag left half", "Tap right half", "Outer stick"] : ["WASD", "J / Click", "Hold Shift"]);
          const id = (await opening.getAttribute("data-controlled-id"))!;
          expect(id).toMatch(/^player-\d$/);
          await expect(opening.locator("canvas:not([data-diorama])")).toHaveAttribute("data-snowball-local", id);
          await expect(opening.locator("#opening-you")).toBeHidden();
          expect((await guide.boundingBox())!.height).toBeLessThan(34);
          await page.screenshot({ path: info.outputPath(`opening-court-${index}.png`) });
          await expect(opening).toHaveCount(0);
          await expect(page.locator("#opening-controls")).toBeHidden();
          await expect(page.locator("canvas:not([data-diorama])")).toHaveAttribute("data-snowball-local", id);
        }));
      }
      for (const page of [creator, returning])
        await enterOnlineCourt(page, sportId, label);
      if (sportId === "snowball-teams") {
        const hud = "canvas:not([data-diorama])";
        await expect(creator.locator(hud)).toHaveAttribute("data-court-renderer", "classic");
        await expect(returning.locator(hud)).toHaveAttribute("data-court-renderer", "three", { timeout: 15000 });
        await expect(returning.locator("canvas[data-diorama]")).toHaveAttribute("data-dropped", "0");
        for (const page of [creator, returning]) await expect(page.locator(hud)).toHaveAttribute("data-rendered-players", "4");
      }
      if (winter) {
        const touch = await returning.context().newCDPSession(returning);
        await touch.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
        const primary = { id: 1, x: 585, y: 200 };
        await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [primary] });
        await checkFake(returning, creator, async () => {
          const fake = returning.getByRole("button", { name: "Fake", exact: true });
          await expect(fake).toBeVisible();
          const box = (await fake.boundingBox())!;
          await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [
            primary, { id: 2, x: box.x + box.width / 2, y: box.y + box.height / 2 },
          ] });
          await expect(fake).toBeHidden();
          await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        });
        await touch.detach();
      }
      if (sportId === "snowball") {
        await expect(creator.locator("#game")).toHaveAttribute("data-phase", "play");
        await enterOnlineCourt(creator, sportId, label);
        await creator.keyboard.down("c");
        try {
          await expect(creator.locator("#game")).toHaveAttribute("data-controlled-action", "duck");
          await creator.screenshot({
            path: ".local-game-tests/cryptball-online-menu-regression/snowball-duck.png",
          });
        } finally {
          await creator.keyboard.up("c");
        }
      }
      if (sportId === "rift-volley")
        await expect(returning.locator("#clock")).toHaveText("FIRST TO 11");
      else await expect(returning.locator("#clock")).not.toHaveText("1:30");
      await enterOnlineCourt(creator, sportId, label);
      await creator.keyboard.press("Escape");
      await expect(
        creator.getByRole("heading", { name: pauseHeading }),
      ).toBeVisible();
      if (winter) await expect(creator.locator("canvas:not([data-diorama])")).toHaveAttribute("data-snowball-local", "");
      await creator.getByRole("button", { name: "Return to play" }).click();
      const returningSeat = await returning.locator("#game").getAttribute("data-controlled-id");
      const oldSeat = fixtureLobby?.seats.find(seat => seat.playerId === returningSeat);
      if (sportId === "snowball-teams") {
        await expect(creator.locator(".mode-roster [data-player]")).toHaveCount(4);
        await enterOnlineCourt(returning, sportId, label);
        const game = returning.locator("#game");
        const before = await game.getAttribute("data-player-y");
        await returning.keyboard.down("KeyS");
        try {
          await expect(game).not.toHaveAttribute("data-player-y", before!);
        } finally {
          await returning.keyboard.up("KeyS");
        }
      }
      if (sportId === "snowball") {
        await returning.evaluate(() => {
          const prefs = JSON.parse(localStorage.getItem("cryptball-preferences")!);
          localStorage.setItem("cryptball-preferences", JSON.stringify({
            ...prefs, skin: "knight", avatarColor: "owls",
          }));
        });
      }
      await returning.reload();
      if (winter) await expect(returning.getByText(/rejoining keeps your current character/i)).toBeVisible();
      await enterName(returning);
      await enterOnlineCourt(returning, sportId, label);
      if (sportId === "snowball") {
        await expect(returning.locator("#game")).toHaveAttribute("data-controlled-id", returningSeat!);
        await expect.poll(() => fixtureLobby?.seats.find(seat => seat.playerId === returningSeat)).toMatchObject({
          skin: "captain", avatarColor: "owls", connected: true,
        });
      }
      await returning.keyboard.press("Escape");
      await expect(
        returning.getByRole("heading", {
          name: pauseHeading,
          exact: true,
        }),
      ).toBeVisible();
      await returning
        .getByRole("button", { name: "Return to play", exact: true })
        .click();
      await expect(returning.locator("#overlay")).toBeHidden();
      if (winter) await expect(returning.locator("canvas:not([data-diorama])")).toHaveAttribute("data-snowball-local", returningSeat!);
      await returning.screenshot({
        path: `.local-game-tests/cryptball-online-menu-regression/${sportId}-reconnected.png`,
      });
      if (sportId === "snowball") {
        for (const page of [creator, returning]) {
          await expect(page.locator("#game")).toHaveAttribute("data-snowball-health", /^[0-3],[0-3],[0-3]$/);
        }
        const touch = await returning.context().newCDPSession(returning);
        const bounds = await returning.getByRole("button", { name: "Duck", exact: true }).boundingBox();
        expect(bounds).toBeTruthy();
        await touch.send("Input.dispatchTouchEvent", {
          type: "touchStart", touchPoints: [{ x: bounds!.x + bounds!.width / 2, y: bounds!.y + bounds!.height / 2 }],
        });
        await expect(returning.locator("#game")).toHaveAttribute("data-controlled-action", "duck");
        await returning.screenshot({
          path: ".local-game-tests/cryptball-online-menu-regression/snowball-touch.png",
        });
        await touch.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
        await expect(returning.locator("#game")).not.toHaveAttribute("data-controlled-action", "duck");
        await touch.detach();

      }
      if (sportId === "snowball-teams") {
        await expect(returning.locator("#game")).toHaveAttribute("data-controlled-id", returningSeat!);
        expect(oldSeat).toBeDefined();
        await expect.poll(() => fixtureLobby?.seats.find(seat => seat.playerId === returningSeat))
          .toMatchObject({ name: oldSeat!.name, team: oldSeat!.team, connected: true, generation: oldSeat!.generation + 1 });
        await expect(returning.locator("#game")).toHaveAttribute("data-dodge-lives", "3,3,3,3");
        await expect(returning.locator(".mode-roster [data-player]")).toHaveCount(4);
        await expect(returning.locator("canvas:not([data-diorama])")).toHaveAttribute("data-rendered-players", "4");
        await expect.poll(async () => {
          const canvas = returning.locator("canvas:not([data-diorama])");
          return canvas.evaluate(node => {
            const positions = JSON.parse(node.dataset.ballPositions ?? "[]") as { id: string }[];
            return positions.length === 4 &&
              positions.length === Number(node.dataset.renderedBalls) &&
              positions.length === new Set(positions.map(ball => ball.id)).size;
          });
        }).toBe(true);

        const fourth = fixtures.pop()!;
        const clockBeforeDeparture = await returning.locator("#clock").textContent();
        await fourth.leave();
        await expect.poll(() => fixtureLobby?.seats.some(seat => seat.name === "Fourth player")).toBe(false);
        await expect(returning.locator("#clock")).not.toHaveText(clockBeforeDeparture!);
        await expect(returning.locator(".mode-roster [data-player]").filter({ hasText: "Fourth player" })).toHaveCount(1);
      }
      if (sportId === "crypt-dodge") {
        await expect(returning.locator("canvas:not([data-diorama])")).toHaveAttribute("data-new-modes-atlas-ready", "true");
        await expect(returning.locator("#game")).toHaveAttribute("data-dodge-lives", /^[0-3],[0-3],[0-3],[0-3]$/);
      }
      expect(errors).toEqual([]);
    } finally {
      await Promise.allSettled(fixtures.map(fixture => fixture.leave()));
      await Promise.all(contexts.map((context) => context.close()));
    }
  });
}

test("public court shows both clients the same assigned clubs", async ({ browser }) => {
  const pages = await Promise.all([browser.newPage(), browser.newPage()]);
  try {
    for (const [index, page] of pages.entries()) {
      await page.goto("/games/cryptball/");
      await chooseOnline(page, "Find a match", "Player " + index);
      await expect(page.locator(".lobby-roster")).toContainText("Player " + index);
    }
    const teams = await pages[0].locator(".lobby-roster strong").allTextContents();
    expect(new Set(teams).size).toBe(2);
    await expect(pages[1].locator(".lobby-roster strong")).toHaveText(teams);
  } finally { await Promise.all(pages.map(page => page.close())); }
});

async function copyInvite(page: Page) {
  await page.getByRole("button", { name: "Copy invite", exact: true }).click();
  await expect(page.getByRole("button", { name: "Invite copied", exact: true })).toBeVisible();
  return page.evaluate(() => navigator.clipboard.readText());
}

test("a joiner hidden through Dodge kickoff gets cover and can take control", async ({ browser }) => {
  const [host, peer] = await Promise.all([browser.newPage(), browser.newPage()]);
  try {
    for (const [index, page] of [host, peer].entries()) {
      await page.goto("http://127.0.0.1:4226/games/cryptball/?sport=crypt-dodge&diagnostics=1");
      await chooseOnline(page, "Find a match", index === 0 ? "Host" : "Peer");
      await expect(page.getByRole("heading", { name: "The next match" })).toBeVisible();
    }
    await peer.evaluate(() => {
      window.dispatchEvent(new Event("blur"));
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await host.getByRole("button", { name: "Start with bots", exact: true }).click();
    const cover = peer.getByRole("button", { name: "Return to play", exact: true });
    await expect(cover).toBeVisible({ timeout: 20000 });
    await peer.evaluate(() => {
      Reflect.deleteProperty(document, "hidden");
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
    });
    await expect(cover).toBeVisible();
    await cover.click();
    await expect(peer.locator("#overlay")).toBeHidden();
    await peer.waitForFunction(() => {
      const diagnostics = (window as unknown as {
        __cryptballPerformance: { export(): { events: { kind: string }[] } };
      }).__cryptballPerformance;
      return diagnostics.export().events.some(event => event.kind === "input-applied");
    });
  } finally {
    await Promise.all([host.close(), peer.close()]);
  }
});

test("Snowball Fight shows a full eight-player match on two independent screens", async ({browser}) => {
  const {BUILD, PROTOCOL} = await import("../protocol");
  const client = new Client("http://127.0.0.1:2568");
  const options = {build: BUILD, protocol: PROTOCOL, sportId: "snowball"};
  const sockets: Room[] = [];
  const pages = await Promise.all([browser.newPage(), browser.newPage()]);
  const classicDownloads: string[] = [];
  pages[0].on("request", request => {
    if (/\/(?:court-[^/]+\.js|diorama\/(?!portraits\.webp)[^/]+)/.test(request.url()))
      classicDownloads.push(request.url());
  });
  try {
    const names = ["Cedar", "Aspen", "Birch", "Pine", "Maple", "Spruce"];
    const host = await client.create("cryptball", {...options, private: true, name: names[0]});
    sockets.push(host);
    host.onMessage("*", () => {});
    host.send("ready");
    for (const [i, page] of pages.entries()) {
      await page.goto(`/games/cryptball/?room=${host.roomId}&sport=snowball&renderer=${i ? "three" : "classic"}`);
      await enterName(page, i ? "Winter" : "Frost");
      await expect(page.locator(".lobby-roster")).toContainText(names[0]);
      await page.getByRole("button", { name: i ? "Next character" : "Previous character" }).click();
      await expect(page.getByRole("combobox", { name: "Uniform color" })).toHaveCount(0);
    }
    for (const name of names.slice(1)) {
      const socket = await client.joinById(host.roomId, {...options, name});
      sockets.push(socket);
      socket.onMessage("*", () => {});
      socket.send("ready");
    }
    for (const page of pages) {
      await enterOnlineCourt(page, "snowball", "Snowball Fight");
      await expect(page.locator("#game")).toHaveAttribute("data-snowball-health", /^(?:[0-3],){7}[0-3]$/);
    }
    const ids = await Promise.all(pages.map(page => page.locator("#game").getAttribute("data-controlled-id")));
    expect(new Set(ids).size).toBe(2);
    await Promise.all(pages.map(async (page, i) => {
      const hud = page.locator("canvas:not([data-diorama])");
      await expect(hud).toHaveAttribute("data-court-renderer", i ? "three" : "classic", { timeout: 15000 });
      await expect(hud).toHaveAttribute("data-rendered-players", "8");
      const tick = () => page.locator("#game").getAttribute("data-tick").then(Number);
      const start = await tick();
      await expect.poll(tick).toBeGreaterThan(start + 10);
    }));
    expect(classicDownloads).toEqual([]);
    await expect(pages[1].locator("canvas[data-diorama]")).toHaveAttribute("data-dropped", "0");
    await pages[1].keyboard.press("j");
    await pages[1].keyboard.press("j");
    await pages[1].screenshot({path: ".local-game-tests/cryptball-online-menu-regression/snowball-full.png"});
    // Losing the optional context must be local. Both clients keep their
    // original seats and the clock keeps advancing through recovery.
    const before = await Promise.all(pages.map(page => page.locator("#game").getAttribute("data-tick").then(Number)));
    await pages[1].locator("canvas[data-diorama]").evaluate((canvas: HTMLCanvasElement) =>
      canvas.getContext("webgl2")!.getExtension("WEBGL_lose_context")!.loseContext());
    await expect(pages[1].locator("canvas[data-diorama]")).toHaveCount(0);
    await Promise.all(pages.map(async (page, i) => {
      await expect(page.locator("canvas:not([data-diorama])")).toHaveAttribute("data-court-renderer", "classic");
      const game = page.locator("#game");
      await expect.poll(() => game.getAttribute("data-tick").then(Number)).toBeGreaterThan(before[i] + 10);
      await expect(game).toHaveAttribute("data-controlled-id", ids[i]!);
      await expect(page.locator("canvas:not([data-diorama])")).toHaveAttribute("data-rendered-players", "8");
    }));
  } finally {
    await Promise.allSettled(sockets.map(socket => socket.leave()));
    await Promise.all(pages.map(page => page.close()));
  }
});

test("two humans start a Snowball duel without bots", async ({browser}, info) => {
  const pages = await Promise.all([browser.newPage(), browser.newPage()]);
  try {
    for (const [index, page] of pages.entries()) {
      await page.goto(`/games/cryptball/?sport=snowball&renderer=${index ? "three" : "classic"}`);
      await chooseOnline(page, "Find a match", index === 0 ? "Juniper" : "Holly");
      await expect(page.getByRole("checkbox", {name: "Fill empty spots with bots"})).not.toBeChecked();
      await page.getByRole("button", { name: index ? "Next character" : "Previous character" }).click();
      if (index === 0) {
        await page.getByRole("button", { name: "Leave", exact: true }).click();
        await page.getByRole("button", { name: "Play online", exact: true }).click();
        await page.getByRole("button", { name: "Find a match", exact: true }).click();
        await expect(page.getByRole("textbox", { name: "Player name" })).toHaveValue("Juniper");
        await expect(page.getByRole("group", { name: "Character selection" })).toBeVisible();
        await page.getByRole("button", { name: "Continue", exact: true }).click();
      }
    }
    await pages[0].getByRole("button", {name: "Start match", exact: true}).click();
    for (const page of pages) {
      await enterOnlineCourt(page, "snowball", "Snowball Fight");
      await expect(page.locator("canvas:not([data-diorama])")).toHaveAttribute("data-rendered-players", "2");
      await expect(page.locator("#game")).toHaveAttribute("data-snowball-health", "3,3");
    }
    const actor = pages[1];
    await expect(pages[0].locator("canvas:not([data-diorama])")).toHaveAttribute("data-court-renderer", "classic");
    await expect(actor.locator("canvas:not([data-diorama])")).toHaveAttribute("data-court-renderer", "three", { timeout: 15000 });
    await expect(actor.locator("#game")).toHaveAttribute("data-phase", "play");
    // The duel starts with the two rivals on opposite sides of the clearing.
    // Cropping the view should reveal a bearing in both renderers.
    for (const [index, page] of pages.entries()) {
      const hud = page.locator("canvas:not([data-diorama])");
      const rival = await pages[1 - index].locator("#game").getAttribute("data-controlled-id");
      await expect(hud).toHaveAttribute("data-snowball-duel", "");
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(hud).toHaveAttribute("data-camera-mode", "follow");
      await expect(hud).toHaveAttribute("data-snowball-duel", rival!);
      await page.screenshot({ path: info.outputPath(`duel-bearing-${index}.png`) });
      await page.setViewportSize({ width: 1280, height: 800 });
      await expect(hud).toHaveAttribute("data-camera-mode", "overview");
      await expect(hud).toHaveAttribute("data-snowball-duel", "");
    }
    await actor.keyboard.down("j");
    await checkFake(actor, pages[0], async () => {
      await expect(actor.locator("#move-hud [data-move=fake]")).toHaveAttribute("data-state", "ready");
      await actor.keyboard.press("f");
      await expect(actor.locator("#game")).toHaveAttribute("data-charging", "false");
      await actor.keyboard.up("j");
    });
    await actor.keyboard.down("j");
    await expect(actor.locator("#game")).toHaveAttribute("data-controlled-action", "charge");
    await actor.keyboard.up("j");
    await expect(actor.locator("#game")).toHaveAttribute("data-controlled-action", "empty");
    await actor.keyboard.press("j");
    await expect(actor.locator("#game")).toHaveAttribute("data-controlled-action", "ready");
    const player = await actor.locator("#game").getAttribute("data-controlled-id");
    const remoteHasBall = () => pages[0].locator("canvas:not([data-diorama])").evaluate((canvas, id) =>
      JSON.parse(canvas.dataset.ballPositions ?? "[]").some((b: { holder: string | null }) => b.holder === id), player);
    await expect.poll(remoteHasBall).toBe(true);
    await actor.keyboard.down("j");
    await expect(actor.locator("#game")).toHaveAttribute("data-charging", "true");
    await actor.keyboard.press("q");
    await expect(actor.locator("#game")).toHaveAttribute("data-controlled-action", "jump");
    await actor.keyboard.up("j");
    await expect(actor.locator("#game")).toHaveAttribute("data-controlled-action", "empty");
    await expect.poll(remoteHasBall).toBe(false);
    await actor.keyboard.press("e");
    await expect.poll(remoteHasBall).toBe(true);
    await actor.screenshot({path: info.outputPath("duel.png")});
    // Loss of the optional GPU surface must leave this same seat playable.
    await actor.locator("canvas[data-diorama]").evaluate((canvas: HTMLCanvasElement) =>
      canvas.getContext("webgl2")!.getExtension("WEBGL_lose_context")!.loseContext());
    await expect(actor.locator("canvas:not([data-diorama])")).toHaveAttribute("data-court-renderer", "classic");
    await expect(actor.locator("#game")).toHaveAttribute("data-controlled-id", player!);
    await actor.keyboard.down("j");
    await expect(actor.locator("#game")).toHaveAttribute("data-charging", "true");
    await actor.keyboard.up("j");
    await expect.poll(remoteHasBall).toBe(false);
  } finally {
    await Promise.all(pages.map(page => page.close()));
  }
});

test("Snowball victory shows the finished athletes and a single vote replays the match", async ({
  page, baseURL,
}, info) => {
  test.setTimeout(300_000);
  const { BUILD, PROTOCOL } = await import("../protocol");
  const opponent = await new Client(process.env.CRYPTBALL_TEST_SERVER ?? "http://127.0.0.1:2568").create("cryptball", {
    build: BUILD, protocol: PROTOCOL, private: true, sportId: "snowball",
    name: "Juniper", skin: "keeper", preferredTeamId: "bats",
  });
  let lobby: import("../protocol").Lobby | undefined;
  opponent.onMessage("*", () => {});
  opponent.onMessage("lobby", value => { lobby = value; });
  try {
    opponent.send("ready");
    const url = new URL("/games/cryptball/", baseURL);
    url.searchParams.set("room", opponent.roomId);
    url.searchParams.set("sport", "snowball");
    await page.goto(url.href);
    await enterName(page, "Rowan");
    await page.getByRole("button", { name: "Start match", exact: true }).click();
    const replay = page.getByRole("button", { name: "Play again", exact: true });
    await expect(replay).toBeVisible({ timeout: 135_000 });
    await expect(page.locator("#overlay")).toContainText("Juniper");
    await expect(page.locator("#overlay")).toContainText("Rowan");
    const stage = page.locator(".victory-hero .snowball-finale");
    await expect(stage).toHaveAttribute("data-finale", /^(champion|duel)$/);
    if (await stage.getAttribute("data-finale") === "duel")
      await expect(stage.getByText("Runner-up", { exact: true })).toBeVisible();
    await expect(stage.getByText("Champion", { exact: true })).toBeVisible();
    const scene = stage.locator("canvas:not([data-diorama])");
    await expect(scene).toBeVisible();
    await scene.evaluate(canvas => { canvas.dataset.mounted = "true"; });
    await page.emulateMedia({ reducedMotion: "reduce" });
    // Wait for a static frame across the stepping interval and lobby timer refresh.
    const frame = () => scene.evaluate(canvas => (canvas as HTMLCanvasElement).toDataURL());
    await expect.poll(async () => {
      const before = await frame();
      await page.waitForTimeout(575);
      return before === await frame();
    }).toBe(true);
    await expect(scene).toHaveAttribute("data-mounted", "true");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const staticFrame = await frame();
    await expect.poll(frame).not.toBe(staticFrame);
    const manifestLoads = await page.evaluate(() => performance.getEntriesByType("resource")
      .filter(entry => new URL(entry.name).pathname.endsWith("/snowball/manifest.json")).length);
    expect(manifestLoads).toBe(1);
    await page.screenshot({ path: info.outputPath("snowball-victory-desktop.png") });
    for (const [width, height] of [[844, 390], [390, 844]]) {
      await page.setViewportSize({ width, height });
      await replay.scrollIntoViewIfNeeded();
      await expect(replay).toBeInViewport();
      await page.screenshot({ path: info.outputPath(`snowball-victory-${width}.png`) });
    }
    await replay.click();
    await expect.poll(() => lobby?.returning?.length).toBe(1);
    expect(lobby?.phase).toBe("results");
    const epoch = lobby!.epoch;
    opponent.send("rematch");
    await expect.poll(() => lobby?.epoch).toBe(epoch + 1);
    await expect.poll(() => lobby?.phase, {timeout: 10000}).toBe("playing");
    await expect(page.locator("#game")).toHaveAttribute("data-phase", "play", { timeout: 15_000 });

    // In the second match only the other player opts in.
    await expect(replay).toBeVisible({ timeout: 135_000 });
    opponent.send("rematch");
    await expect.poll(() => lobby?.phase, { timeout: 40_000 }).toBe("waiting");
    expect(lobby?.seats.map(seat => [seat.name, seat.ready])).toEqual([["Juniper", true]]);
    await expect(page.getByRole("button", { name: "Play online", exact: true })).toBeVisible();
    await expect(page.locator("#notice")).toContainText("replay window");
  } finally {
    await opponent.leave();
  }
});

test("a returning player recruits from the waiting room and sees the new countdown", async ({
  page, baseURL,
}) => {
  test.setTimeout(200_000);
  const { BUILD, PROTOCOL } = await import("../protocol");
  const client = new Client(process.env.CRYPTBALL_TEST_SERVER ?? "http://127.0.0.1:2568");
  const options = { build: BUILD, protocol: PROTOCOL, sportId: "snowball" };
  const opponent = await client.create("cryptball", { ...options, private: true, name: "Aspen" });
  opponent.onMessage("*", () => {});
  let recruit: Room | undefined;
  try {
    opponent.send("ready");
    const url = new URL("/games/cryptball/", baseURL);
    url.searchParams.set("room", opponent.roomId);
    url.searchParams.set("sport", "snowball");
    await page.goto(url.href);
    await enterName(page, "Willow");
    await page.getByRole("button", { name: "Start match", exact: true }).click();
    const replay = page.getByRole("button", { name: "Play again", exact: true });
    await expect(replay).toBeVisible({ timeout: 135_000 });
    await replay.click();
    await expect(page.locator(".lobby-roster")).toContainText("Willow", { timeout: 40_000 });

    recruit = await client.joinById(opponent.roomId, { ...options, name: "Cedar" });
    recruit.onMessage("*", () => {});
    recruit.send("ready");
    await page.getByRole("button", { name: "Start match", exact: true }).click();
    await expect(page.locator('#game[data-opening="true"] #opening-countdown')).toBeVisible();
    await expect(page.locator(".victory-panel")).toHaveCount(0);
    await expect(page.locator("#game")).toHaveAttribute("data-phase", "play", { timeout: 15_000 });
  } finally {
    if (recruit) await recruit.leave();
    if (opponent.connection.isOpen) await opponent.leave();
  }
});

test("online Snowball retries controller reads after a local denial", async ({ page, browser }) => {
  const peer = await browser.newPage();
  try {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "getGamepads", { configurable: true, value() {
        document.documentElement.dataset.padDenied = "true";
        throw new DOMException("Controller blocked", "SecurityError");
      } });
    });
    await page.goto("/games/cryptball/?sport=snowball");
    await page.getByRole("button", { name: "Single player", exact: true }).click();
    await page.getByRole("button", { name: "Begin", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-pad-denied", "true", { timeout: 15000 });
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Title", exact: true }).click();
    await page.evaluate(() => {
      Object.defineProperty(navigator, "getGamepads", { value() {
        document.documentElement.dataset.padRecovered = "true";
        return [];
      } });
    });
    await chooseOnline(page, "Find a match", "Maple");
    await peer.goto("/games/cryptball/?sport=snowball");
    await chooseOnline(peer, "Find a match", "Cedar");
    await expect(page.locator(".lobby-roster")).toContainText("Cedar");
    await page.getByRole("button", { name: "Start match", exact: true }).click();
    await enterOnlineCourt(page, "snowball", "Snowball Fight");
    await expect(page.locator("html")).toHaveAttribute("data-pad-recovered", "true");
  } finally {
    await peer.close();
  }
});
