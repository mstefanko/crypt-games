import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
async function active(page:Page) {
  await expect.poll(async()=>{
    const resume=page.getByRole('button',{name:'Resume',exact:true});if(await resume.isVisible())await resume.click();
    return page.locator('#game').evaluate(g=>(g as HTMLElement).dataset.menu==='play'&&(g as HTMLElement).dataset.phase==='play');
  },{timeout:30000}).toBe(true);
}
async function screenshot(page:Page,name:string){await page.screenshot({path:test.info().outputPath(`${name}.png`)});}
for(const [mode,label] of [['crypt-dodge','Crypt Dodge'],['crypt-guardian','Crypt Guardian']] as const)test(`${label} selection starts a complete mode with loaded art and honest specials`,async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(`/games/cryptball/?sport=${mode}`);
  await expect(page.getByRole('heading',{name:'CRYPT GAMES',level:1,exact:true})).toBeVisible();
  await expect(page.locator('.sport-selector button')).toHaveCount(8);
  await expect(page.locator('.title-menu > p')).toHaveCount(0);
  if(mode==='crypt-guardian')await expect(page.locator('#opponent-team')).toHaveCount(0);
  await page.getByRole('button',{name:'Single player',exact:true}).click();await active(page);
  await expect(page.locator('canvas:not([data-diorama])')).toHaveAttribute('data-new-modes-atlas-ready','true');
  await expect(page.locator('#special-hud')).toHaveCount(0);
  await expect(page.locator('canvas:not([data-diorama])')).toHaveAttribute('data-rendered-balls','2');
  await expect(page.locator('.mode-roster span')).toHaveCount(mode==='crypt-guardian'?2:4);
  await expect(page.locator('#move-hud .move-slot:visible')).toHaveCount(5);
  await expect(page.locator('#move-hud [data-move=dash] kbd')).toHaveText('Space');
  // A transient input gate must not relocate the roster or the boss meter.
  expect(await page.locator('#move-hud').evaluate(strip => {
    const positions = () => Array.from(document.querySelectorAll('.mode-roster, #mode-hud > *'),
      item => item.getBoundingClientRect().top);
    const before = positions();
    strip.toggleAttribute("hidden", true);
    const after = positions();
    strip.toggleAttribute("hidden", false);
    return before.every((top, i) => top === after[i]);
  })).toBe(true);
  if(mode==='crypt-dodge'){
    await expect(page.locator('#game')).toHaveAttribute('data-dodge-lives',/^[0-3],[0-3],[0-3],[0-3]$/);
    await expect(page.locator('canvas:not([data-diorama])')).toHaveAttribute('data-ball-frame',/^new\.object\.ball-/);
    await page.keyboard.down('j');await page.waitForTimeout(180);await page.keyboard.up('j');
    await page.keyboard.press('Shift');
  }else{
    await expect(page.locator('canvas:not([data-diorama])')).toHaveAttribute('data-guardian-floor-previews','false');
    await expect(page.locator('#game')).toHaveAttribute('data-guardian-hp',/^[1-9]\d*$/);
    await expect(page.getByRole('progressbar',{name:'Guardian health'})).toBeVisible();
    await page.keyboard.down('k');await expect(page.locator('#game')).toHaveAttribute('data-pass-held','true');await page.keyboard.up('k');await expect(page.locator('#game')).toHaveAttribute('data-pass-held','false');
  }
  await screenshot(page,`${mode}-live`);expect(errors).toEqual([]);
});

test('guardian practice exposes real family and immortal configuration',async({page})=>{
  await page.goto('/games/cryptball/?sport=crypt-guardian');await page.getByRole('button',{name:'Practice',exact:true}).click();
  await page.getByLabel('Practice weapon family').selectOption('maul');await page.getByLabel('Immortal athletes (practice only)').check();
  await page.getByRole('button',{name:'Begin practice',exact:true}).click();await active(page);
  await expect(page.locator('canvas:not([data-diorama])')).toHaveAttribute('data-guardian-weapon','maul');
  await expect(page.locator('#clock')).toHaveText('PRACTICE');await expect(page.locator('canvas:not([data-diorama])')).toHaveAttribute('data-guardian-cover','');
  await expect(page.locator('canvas:not([data-diorama])')).toHaveAttribute('data-rendered-balls','2');
  await expect(page.locator('canvas:not([data-diorama])')).toHaveAttribute('data-guardian-floor-previews','true',{timeout:15000});
  await screenshot(page,'guardian-maul-practice');
});

test.describe('new-mode touch targets',()=>{
  test.use({hasTouch:true});
  test('dodge primary thumb catches immediately and never turns a held catch into a shot',async({page,browserName})=>{
    test.skip(browserName!=='chromium','CDP multi-touch');await page.setViewportSize({width:844,height:390});
    const cdp=await page.context().newCDPSession(page);await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5});
    await page.goto('/games/cryptball/?sport=crypt-dodge');await page.getByRole('button',{name:'Single player',exact:true}).click();await active(page);
    const game=page.locator('#game');
    // If opening possession belongs to us, release it through actual controls.
    if(await game.getAttribute('data-dodge-holder')===await game.getAttribute('data-controlled-id')){
      await page.keyboard.down('j');await page.waitForTimeout(180);await page.keyboard.up('j');await page.waitForTimeout(200);
    }
    const bounds=(await page.locator('canvas:not([data-diorama])').boundingBox())!;
    const move={id:1,x:bounds.x+bounds.width*.15,y:bounds.y+bounds.height*.65};
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[move]});
    await expect(page.locator('#mode-action')).toHaveCount(0);
    const before=Number(await game.getAttribute('data-controlled-catch-start'));
    const action={id:2,x:bounds.x+bounds.width*.75,y:bounds.y+bounds.height*.55};
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[move,action]});
    await expect.poll(async()=>Number(await game.getAttribute('data-controlled-catch-start'))).toBeGreaterThan(before);
    await page.waitForTimeout(250);await expect(game).toHaveAttribute('data-charging','false');
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await screenshot(page,'dodge-touch-catch');
  });
});

for(const mode of ['crypt-dodge','crypt-guardian'] as const)test(`${mode} movement advances run animation and keeps both balls legible`,async({page})=>{
  await page.goto(`/games/cryptball/?sport=${mode}`);await page.getByRole('button',{name:'Single player',exact:true}).click();await active(page);
  const canvas=page.locator('canvas:not([data-diorama])');const before=Number(await canvas.getAttribute('data-controlled-run-phase'));
  await page.keyboard.down('ArrowLeft');await page.waitForTimeout(100);
  const firstFrame=await canvas.getAttribute('data-controlled-frame');
  await expect.poll(()=>canvas.getAttribute('data-controlled-frame')).not.toBe(firstFrame);
  await page.keyboard.up('ArrowLeft');
  expect(Number(await canvas.getAttribute('data-controlled-run-phase'))).toBeGreaterThan(before);
  await expect(canvas).toHaveAttribute('data-rendered-balls','2');
  await page.waitForTimeout(2500);await screenshot(page,`${mode}-midcombat`);
});

test('Snowball contestants pack with E and dive once while holding Space', async ({ page }, info) => {
  await page.clock.setFixedTime(new Date('2026-12-10T15:00:00Z'));
  await page.goto('/games/cryptball/?sport=snowball');
  await page.getByRole('button', { name: 'Single player', exact: true }).click();
  await page.getByRole('button', { name: 'Previous character' }).click();
  await page.getByRole('button', { name: 'Begin', exact: true }).click();
  await active(page);
  const game = page.locator('#game');
  await expect(page.locator('canvas:not([data-diorama])')).toHaveAttribute('data-rendered-players', '8');
  await page.keyboard.down('j');
  await expect(game).toHaveAttribute('data-controlled-action', 'charge');
  await page.keyboard.up('j');
  await expect(game).toHaveAttribute('data-controlled-action', 'empty');
  await page.keyboard.down('e');
  await expect(game).toHaveAttribute('data-controlled-action', 'gather');
  await page.screenshot({ path: info.outputPath('gather.png') });
  await expect(game).toHaveAttribute('data-controlled-action', 'ready');
  await page.keyboard.up('e');
  await expect(game).toHaveAttribute('data-controlled-action', 'ready');
  await page.screenshot({ path: info.outputPath('yard.png') });
  const actionChanges = game.evaluate(element => new Promise<string[]>(resolve => {
    const actions: string[] = [element.getAttribute('data-controlled-action')!];
    const observer = new MutationObserver(() => {
      const action = element.getAttribute('data-controlled-action')!;
      if (actions.at(-1) !== action) actions.push(action);
    });
    observer.observe(element, { attributes: true, attributeFilter: ['data-controlled-action'] });
    setTimeout(() => { observer.disconnect(); resolve(actions); }, 1600);
  }));
  await page.keyboard.down('Space');
  const actions = await actionChanges;
  await page.keyboard.up('Space');
  expect(actions.filter(action => action === 'dodge')).toHaveLength(1);
  expect(actions).toContain('dodge-recover');
  await expect(game).toHaveAttribute('data-controlled-action', 'ready');
});

test('Snowball shows the platform approach and climbs across with a packed ball', async ({ page }) => {
  // This seed starts the local athlete just behind the east side of the shed.
  await page.clock.setFixedTime(new Date('2026-12-10T15:00:00.003Z'));
  await page.goto('/games/cryptball/?sport=snowball');
  await page.getByRole('button', { name: 'Single player', exact: true }).click();
  await page.getByRole('button', { name: 'Begin', exact: true }).click();
  await active(page);
  const game = page.locator('#game');
  await page.keyboard.down('a');
  await page.waitForFunction(() => Number(document.querySelector('#game')?.getAttribute('data-player-x')) <= 80 * 256);
  await page.keyboard.up('a');
  await page.keyboard.down('s');
  await expect(page.locator('#move-hud [data-move=dive]')).toContainText(/climb/i);
  await page.keyboard.press('Space');
  await page.keyboard.up('s');
  await expect(game).toHaveAttribute('data-controlled-action', 'climb');
  await expect(game).toHaveAttribute('data-controlled-action', 'ready');
  expect(Number(await game.getAttribute('data-player-y'))).toBeGreaterThan(-16 * 256);
});

test.describe('Snowball touch traversal', () => {
  test.use({ hasTouch: true, viewport: { width: 844, height: 390 } });
  test('a movement thumb and the contextual Dive button vault the mound', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'CDP multi-touch');
    await page.clock.setFixedTime(new Date('2026-12-10T15:00:00.007Z'));
    await page.goto('/games/cryptball/?sport=snowball');
    await page.getByRole('button', { name: 'Single player', exact: true }).click();
    await page.getByRole('button', { name: 'Begin', exact: true }).click();
    await active(page);
    const cdp = await page.context().newCDPSession(page);
    const thumb = { id: 1, x: 140, y: 260 };
    const up = { ...thumb, y: 190 };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [thumb] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [up] });
    const vault = page.getByRole('button', { name: /vault/i });
    await expect(vault).toBeEnabled();
    const box = (await vault.boundingBox())!;
    const tap = { id: 2, x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [up, tap] });
    const game = page.locator('#game');
    await expect(game).toHaveAttribute('data-controlled-action', 'vault');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(game).toHaveAttribute('data-controlled-action', 'ready');
    await expect(game).toHaveAttribute('data-menu', 'play');
    expect(Number(await game.getAttribute('data-player-y'))).toBeLessThan(21 * 256);
  });
});

test('Snowball character selection wraps, keeps the assigned solo uniform, and saves the character', async ({ page }, info) => {
  await page.goto('/games/cryptball/?sport=snowball');
  await page.getByRole('button', { name: 'Single player', exact: true }).click();
  const previous = page.getByRole('button', { name: 'Previous character' });
  const next = page.getByRole('button', { name: 'Next character' });
  const colorPicker = page.getByRole('combobox', { name: 'Uniform color' });
  const name = (text: string) => page.locator('#overlay').getByText(text, { exact: true });
  const portrait = page.locator('#overlay img[src*="/snowball/select/"]');
  const loaded = () => expect.poll(() => portrait.evaluate((image: HTMLImageElement) =>
    image.complete && image.naturalWidth > 0,
  )).toBe(true);

  await expect(previous).toHaveAccessibleDescription(/Crypt Knight.*1 of 8/);
  await expect(name('Crypt Knight')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Player name' })).toHaveCount(0);
  await loaded();
  await page.screenshot({ path: info.outputPath('desktop-solo.png') });
  await previous.focus();
  await previous.press('ArrowLeft');
  await expect(name('Pirate Captain')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Pirate Captain' })).toHaveText('Pirate Captain, 8 of 8.');
  await expect(previous).toBeFocused();
  await previous.press('ArrowRight');
  await expect(name('Crypt Knight')).toBeVisible();
  await next.press('Space');
  await expect(name('Lantern Keeper')).toBeVisible();

  await expect(colorPicker).toHaveCount(0);
  const portraits = new Set<string>();
  for (const [index, character] of [
    'Lantern Keeper', 'Graveyard Groundskeeper', 'Snow Cowboy', 'Snow Pilot', 'Snow Gentleman', 'Crypt Witch', 'Pirate Captain', 'Crypt Knight',
  ].entries()) {
    if (index > 0) await next.click();
    await expect(name(character)).toBeVisible();
    await loaded();
    await expect(portrait).toHaveAttribute('src', /-ivory\.png$/);
    portraits.add((await portrait.getAttribute('src'))!);
  }
  expect(portraits.size).toBe(8);
  await previous.click();

  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.setViewportSize({ width: 844, height: 390 });
  await page.reload();
  await page.getByRole('button', { name: 'Practice', exact: true }).click();
  await expect(name('Pirate Captain')).toBeVisible();
  await expect(portrait).toHaveAttribute('src', /captain-ivory\.png$/);
  await expect(page.getByText(/start with a packed snowball/i)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Begin', exact: true })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('textbox', { name: 'Player name' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Begin', exact: true }).click();
  await active(page);
  await expect(page.locator('#game')).toHaveAttribute('data-controlled-action', 'ready');
});

test('Snowball defaults to Battle Royale and starts 4v4 on the chosen side', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/games/cryptball/?sport=snowball');
  await page.getByRole('button', { name: 'Single player', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Battle Royale', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Teams', exact: true }).click();
  await page.getByRole('combobox', { name: 'Side', exact: true }).selectOption({ label: 'Foxes' });
  await page.getByRole('button', { name: 'Next character' }).click();
  await expect(page.locator('.snow-character-portrait')).toHaveAttribute('src', /keeper-ember\.png$/);
  await page.getByRole('button', { name: 'Begin', exact: true }).click();
  const canvas = page.locator('canvas:not([data-diorama])');
  await expect(page.locator('#prompt')).toHaveText(/ROUND 1 · THROWS IN/);
  await expect(canvas).toHaveAttribute('data-snowball-local', 'player-4');
  await expect(page.locator('#opening-you')).toBeHidden();
  await expect(canvas).toHaveAttribute('data-rendered-players', '8');
  await expect(canvas).toHaveAttribute('data-rendered-balls', '8');
  await expect.poll(() => canvas.evaluate(node => JSON.parse(node.dataset.ballPositions!).map((ball: { holder: string }) => ball.holder).sort())).toEqual(
    Array.from({ length: 8 }, (_, i) => `player-${i}`),
  );
  await page.screenshot({ path: info.outputPath('snowball-teams-desktop.png') });
  await active(page);
  await expect(page.locator('#game')).toHaveAttribute('data-controlled-id', 'player-4');
  await expect(canvas).toHaveAttribute('data-snowball-local', 'player-4');
  await expect(page.locator('#game')).toHaveAttribute('data-dodge-lives', /^(?:[0-3],){7}[0-3]$/);
  expect(errors).toEqual([]);
});

async function startWinterCourt(page: Page, mode: 'snowball' | 'snowball-teams') {
  // Keep the eight-player spawn and bot decisions repeatable across browser runs.
  await page.clock.setFixedTime(new Date('2026-12-10T15:00:00Z'));
  await page.goto('/games/cryptball/?sport=snowball');
  await page.getByRole('button', { name: 'Single player', exact: true }).click();
  if (mode === 'snowball-teams') await page.getByRole('button', { name: 'Teams', exact: true }).click();
  await page.getByRole('button', { name: 'Begin', exact: true }).click();
  await active(page);
  await expect(page.locator('canvas:not([data-diorama])')).toHaveAttribute('data-rendered-players', '8');
}

const travelKeys = (page: Page) => page.locator('#move-hud :is([data-move=dive],[data-move=slide],[data-move=jump]) kbd');

test('Snowball move strip tracks power and shared recovery, then expands in pause', async ({ page }) => {
  await startWinterCourt(page, 'snowball-teams');
  const strip = page.locator('#move-hud');
  const primary = strip.locator('[data-move=primary]');
  await expect(strip.locator('[data-move]')).toHaveCount(6);
  await expect(primary).toContainText(/throw/i);
  await expect(strip.locator('[data-move=fake]')).toHaveAttribute('data-state', 'blocked');
  const primaryNode = await primary.elementHandle();
  await page.keyboard.down('j');
  await expect(primary).toContainText(/\d+%/);
  await expect(strip.locator('[data-move=fake]')).toHaveAttribute('data-state', 'ready');
  await page.keyboard.up('j');
  await expect(primary).toContainText(/pack/i);
  expect(await primary.evaluate((element, original) => element === original, primaryNode)).toBe(true);
  await page.keyboard.press('r');
  await expect(strip.locator('[data-move=dive]')).toContainText(/\d+\.\ds/i);
  await expect(strip.locator('[data-move=jump]')).toHaveAttribute('data-state', 'cooldown');
  await page.keyboard.press('Escape');
  await expect(strip).toBeHidden();
  await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeFocused();
  const guide = page.locator('#overlay details').filter({ has: page.locator('summary', { hasText: /moves/i }) });
  await guide.locator('summary').press('Enter');
  await expect(guide).toHaveAttribute('open', '');
  await expect(guide.locator('strong').first()).toHaveText('Throw / Pack');
  await expect(guide.locator('kbd').first()).toHaveText('J / E');
  await expect(guide).toContainText(/dive/i);
  await page.keyboard.press('Escape');
  await expect(strip).toBeVisible();
  await expect(strip.locator('[data-move=jump]')).toHaveAttribute('data-state', 'ready');
  for (const [width, height] of [[844, 390], [700, 715], [390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => strip.evaluate(el => {
      const bar = el.getBoundingClientRect();
      const roster = document.querySelector('.mode-roster')!.getBoundingClientRect();
      return bar.left >= 0 && bar.right <= innerWidth && bar.bottom <= innerHeight &&
        bar.top >= roster.bottom && el.scrollWidth <= el.clientWidth + 1 &&
        Array.from(el.querySelectorAll('[data-move]')).every(slot => {
          const rect = slot.getBoundingClientRect();
          return rect.left >= bar.left && rect.right <= bar.right && slot.scrollWidth <= slot.clientWidth + 1;
        }) &&
        document.elementFromPoint(bar.x + bar.width / 2, bar.y + bar.height / 2)?.tagName === 'CANVAS';
    })).toBe(true);
  }
});

const ready = /MOUSE AIMS · CLICK TO THROW$/;
const packing = /PACKING \d+%/;
const empty = /EMPTY · STOP · .* TO PACK/;
const snowballPrompt = (page: Page) => page.locator('#mode-hud [role=status]');

for (const mode of ['snowball', 'snowball-teams'] as const) {
  test(`${mode} uses the standard controller to throw, pack, duck and dive`, async ({ page }) => {
    await page.addInitScript(() => {
      const pad = {
        id: 'Snowball test controller', connected: true, mapping: 'standard', index: 0,
        axes: [0, 0, 0, 0],
        buttons: Array.from({ length: 11 }, () => ({ pressed: false, value: 0 })),
      };
      Object.defineProperty(navigator, 'getGamepads', { value: () => [pad] });
    });
    const setButton = (index: number, pressed: boolean) => page.evaluate(([index, pressed]) => {
      const button = navigator.getGamepads()[0]!.buttons[index] as { pressed: boolean; value: number };
      button.pressed = pressed;
      button.value = Number(pressed);
    }, [index, pressed] as const);
    await startWinterCourt(page, mode);
    const game = page.locator('#game'), prompt = snowballPrompt(page);

    const steer = (x: number) => page.evaluate(value => {
      (navigator.getGamepads()[0]!.axes as number[])[0] = value;
    }, x);
    await steer(1);
    await setButton(10, true);
    await expect(prompt).toContainText('SPRINTING');
    await setButton(10, false);
    await expect(prompt).not.toContainText('SPRINTING');
    await steer(0);

    await setButton(0, true);
    await expect(game).toHaveAttribute('data-charging', 'true');
    await setButton(3, true);
    await expect(game).toHaveAttribute('data-charging', 'false');
    await setButton(3, false);
    await setButton(0, false);
    await expect(prompt).toContainText('RIGHT STICK AIMS · TAP RT TO THROW');
    await setButton(7, true);
    await expect(prompt).toHaveText(/RELEASE TO THROW$/);
    await setButton(7, false);
    await expect(prompt).toContainText('EMPTY · STOP · TAP RT TO PACK');
    await setButton(2, true);
    await expect(prompt).toHaveText(packing);
    await setButton(2, false);
    await expect(prompt).toContainText('TAP RT AGAIN TO THROW');
    await setButton(0, true);
    await expect(game).toHaveAttribute('data-charging', 'true');
    await setButton(0, false);
    await expect(prompt).toHaveText(/(?:^| · )EMPTY$/);
    await setButton(4, true);
    await expect(game).toHaveAttribute('data-controlled-action', 'duck');
    await setButton(4, false);
    await setButton(5, true);
    await expect(game).toHaveAttribute('data-controlled-action', 'dodge');
    await setButton(5, false);
    await expect(travelKeys(page)).toHaveText(['RB', 'LT', 'B']);
    await expect(page.locator('#move-hud .move-hint kbd')).toHaveText('Esc');
    await expect(page.locator('#move-hud [data-move=dive]')).toHaveAttribute('data-state', 'ready');
    await page.keyboard.press('c');
    await expect(travelKeys(page)).toHaveText([/^space$/i, 'R', 'Q']);
    await setButton(2, true);
    await expect(prompt).toHaveText(packing);
    await setButton(2, false);
    await expect(prompt).toContainText('PACKED');
    await expect(travelKeys(page)).toHaveText(['RB', 'LT', 'B']);
    // Keep RT down while the other hand starts the move. LT is analog.
    const moveButton = mode === 'snowball' ? 6 : 1;
    await setButton(7, true);
    await expect(game).toHaveAttribute('data-charging', 'true');
    await setButton(moveButton, true);
    await expect(game).toHaveAttribute('data-controlled-action', moveButton === 6 ? 'slide' : 'jump');
    await setButton(7, false);
    await setButton(moveButton, false);
    await expect(prompt).toContainText('EMPTY');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'How to play', exact: true }).click();
    await expect(page.getByText(/Run with the left stick and aim with the right stick.*L3.*sprint/)).toBeVisible();
    await expect(page.getByText(/press A, RT or X to pack/)).toBeVisible();
  });
}

for (const mode of ['snowball', 'snowball-teams'] as const) {

  for (const armed of [true, false]) {
    test(`${mode} right mouse dives on press while ${armed ? 'armed' : 'empty'}`, async ({ page }) => {
      const atlas = JSON.parse(await readFile(new URL('../public/assets/snowball/manifest.json', import.meta.url), 'utf8'));
      const atlasRequests: URL[] = [];
      await page.route(/\/assets\/snowball\/(?:manifest\.json|page-\d+\.png)(?:\?|$)/, async route => {
        const url = new URL(route.request().url());
        atlasRequests.push(url);
        if (url.pathname.endsWith('/manifest.json') && !url.searchParams.has('v')) {
          // Simulate a cached pre-dive manifest under the old public URL.
          const clips = Object.fromEntries(Object.entries(atlas.clips).filter(([id]) => !id.includes('.dive-')));
          await route.fulfill({ json: { ...atlas, clips } });
          return;
        }
        await route.continue();
      });
      await startWinterCourt(page, mode);
      expect(atlasRequests).toHaveLength(1 + Object.keys(atlas.pages).length);
      const revision = atlasRequests[0]!.searchParams.get('v');
      expect(revision).toBeTruthy();
      expect(atlasRequests.every(url => url.searchParams.get('v') === revision)).toBe(true);
      const prompt = snowballPrompt(page);
      const slide = page.locator('#move-hud [data-move=slide]');
      const bounds = (await page.locator('canvas:not([data-diorama])').boundingBox())!;
      const x = bounds.x + bounds.width * .24, y = bounds.y + bounds.height * .55;
      await page.mouse.move(x, y);
      await expect(prompt).toHaveText(ready);
      if (!armed) {
        await page.mouse.click(x, y);
        await expect(prompt).toHaveText(empty);
      }
      await expect(travelKeys(page)).toHaveText([/^space$/i, 'R', 'Q']);
      if (armed) {
        await page.mouse.down({ button: 'left' });
        await expect(prompt).toHaveText(/RELEASE TO THROW$/);
      }
      await page.locator('canvas:not([data-diorama])').evaluate(canvas => {
        const frames = new Set<string>();
        const observer = new MutationObserver(() => {
          const frame = canvas.getAttribute('data-controlled-frame');
          if (frame) frames.add(frame);
        });
        observer.observe(canvas, { attributes: true, attributeFilter: ['data-controlled-frame'] });
        Object.assign(canvas, { observedDiveFrames: frames });
      });
      await page.mouse.down({ button: 'right' });
      // The cooldown is still observable if a bot hit interrupts the dive.
      await expect(slide).toContainText(/\d+\.\ds/i);
      await page.mouse.up({ button: 'right' });
      if (armed) {
        // Let the window expire. Releasing after it closes must keep the ball.
        await expect(page.locator('#game')).toHaveAttribute('data-charging', 'false');
        await page.mouse.up({ button: 'left' });
      }
      const expectedFrames = Object.keys(atlas.clips).filter(id => id.includes('.dive-extend.')).map(id => {
        const { x, y, width, height } = atlas.frames[atlas.clips[id][0]];
        return `${x}:${y}:${width}:${height}`;
      });
      await expect.poll(() => page.locator('canvas:not([data-diorama])').evaluate((canvas, frames) =>
        frames.some(frame => (canvas as HTMLCanvasElement & { observedDiveFrames: Set<string> }).observedDiveFrames.has(frame)),
      expectedFrames)).toBe(true);
      await expect(prompt).toHaveText(armed ? ready : empty);

      if (armed) {
        await page.keyboard.press('Escape');
        await page.getByRole('button', { name: 'How to play', exact: true }).click();
        await expect(page.getByRole('heading', { name: 'Essentials' })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Tricks' })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Rules' })).toBeVisible();
        await expect(page.getByText(/blue halfway mark.*snap throw.*Damage stays the same/)).toBeVisible();
        await expect(page.getByText(/Right-click or press Space to dive/)).toBeVisible();
        await page.setViewportSize({ width: 844, height: 390 });
        await expect(page.getByRole('button', { name: 'Back', exact: true })).toBeInViewport({ ratio: 1 });
        await page.getByRole('heading', { name: 'Rules' }).scrollIntoViewIfNeeded();
        await expect(page.getByRole('heading', { name: 'Rules' })).toBeInViewport({ ratio: 1 });
        await page.setViewportSize({ width: 1280, height: 720 });
        await page.getByRole('button', { name: 'Back', exact: true }).click();
        await page.getByRole('button', { name: 'Settings', exact: true }).click();
        await page.getByText('Controls', { exact: true }).click();
        await expect(page.getByText(/Right-click or press Space to dive/)).toBeVisible();
      }
    });
  }

  test(`${mode} held Shift carries a slide throw into a reverse sprint`, async ({ page }) => {
    await startWinterCourt(page, mode);
    const game = page.locator('#game');
    // Sample simulation ticks so rendering cadence doesn't set the speed expectation.
    const speed = () => game.evaluate(async element => {
      const data = (element as HTMLElement).dataset;
      const start = Number(data.tick), x = Number(data.playerX);
      for (let i = 0; i < 60 && Number(data.tick) < start + 5; ++i)
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      return (Number(data.playerX) - x) * 60 / (256 * (Number(data.tick) - start));
    });
    await page.keyboard.down('d');
    await page.keyboard.down('ShiftLeft');
    await expect.poll(speed).toBeCloseTo(120, 0);
    await page.keyboard.press('r');
    await page.waitForSelector('#game[data-controlled-action=slide]');
    await page.mouse.click(530, 350);
    await page.keyboard.up('d');
    await page.keyboard.down('a');
    await expect(snowballPrompt(page)).toContainText('EMPTY');
    await expect.poll(speed).toBeCloseTo(-120, 0);
    await page.keyboard.up('ShiftLeft');
    await expect.poll(speed).toBeCloseTo(-96, 0);
    await page.keyboard.up('a');
  });

  test(`${mode} desktop movement cancels a held pack and a click starts a new one`, async ({ page }, info) => {
    await startWinterCourt(page, mode);
    const canvas = page.locator('canvas:not([data-diorama])');
    const game = page.locator('#game');
    const prompt = snowballPrompt(page);
    await expect(prompt).toContainText('FACE YOUR TARGET · TAP J TO THROW');
    await page.keyboard.press('j');
    await expect(prompt).toHaveText(empty);

    await page.keyboard.down('j');
    await expect(prompt).toHaveText(packing);
    const yBefore = await game.getAttribute('data-player-y');
    await page.keyboard.down('ArrowDown');
    await expect(prompt).toHaveText(empty);
    await expect.poll(() => game.getAttribute('data-player-y')).not.toBe(yBefore);
    await page.keyboard.up('ArrowDown');
    await page.waitForTimeout(650);
    await expect(prompt).toHaveText(empty);
    await page.keyboard.up('j');

    await canvas.click({ position: { x: 620, y: 340 } });
    await expect(prompt).toHaveText(packing);
    await page.screenshot({ path: info.outputPath('desktop-packing.png') });
    await expect(prompt).toContainText('CLICK AGAIN TO THROW');
    await expect(game).toHaveAttribute('data-charging', 'false');
    await page.screenshot({ path: info.outputPath('desktop-ready.png') });
  });

  test(`${mode} desktop dive cancels packing`, async ({ page }) => {
    await startWinterCourt(page, mode);
    const game = page.locator('#game');
    const prompt = snowballPrompt(page);
    await page.keyboard.press('j');
    await expect(prompt).toHaveText(empty);

    await page.keyboard.press('e');
    await expect(prompt).toHaveText(packing);
    await page.keyboard.press('Space');
    await expect(game).toHaveAttribute('data-controlled-action', 'dodge');
    await expect(game).toHaveAttribute('data-controlled-action', mode === 'snowball' ? 'empty' : 'idle');
    await expect(prompt).toHaveText(empty);
  });

  test(`${mode} holds primary to pack only once`, async ({ page }) => {
    await startWinterCourt(page, mode);
    const game = page.locator('#game');
    const prompt = snowballPrompt(page);
    await page.keyboard.press('j');
    await expect(prompt).toHaveText(empty);

    await page.keyboard.down('j');
    await expect(prompt).toHaveText(packing);
    await expect(prompt).toContainText('TAP J AGAIN TO THROW');
    await expect(game).toHaveAttribute('data-charging', 'false');
    await page.keyboard.up('j');
    await page.waitForTimeout(200);
    await expect(prompt).toContainText('TAP J AGAIN TO THROW');
    await page.keyboard.press('j');
    await expect(prompt).toHaveText(/(?:^| · )EMPTY$/);
  });

  test(`${mode} holds crouch with C`, async ({ page }) => {
    await startWinterCourt(page, mode);
    const game = page.locator('#game');
    await page.keyboard.down('c');
    await expect(game).toHaveAttribute('data-controlled-action', 'duck');
    await page.keyboard.up('c');
    await expect(game).not.toHaveAttribute('data-controlled-action', 'duck');
  });

  test.describe(`${mode} personal supply on touch`, () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 844, height: 390 } });
    test('a second thumb starts a move without swallowing the throw', async ({ page, browserName }) => {
      test.skip(browserName !== 'chromium', 'Uses CDP touch input');
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      const left = mode === 'snowball-teams';
      await page.addInitScript(leftHanded => localStorage.setItem('cryptball-preferences',
        JSON.stringify({ leftHanded })), left);
      await startWinterCourt(page, mode);
      const game = page.locator('#game');
      const action = { id: 1, x: left ? 240 : 604, y: 170 };
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [action] });
      await expect(game).toHaveAttribute('data-charging', 'true');
      const name = left ? 'Jump' : 'Slide';
      const box = (await page.getByRole('button', { name, exact: true }).boundingBox())!;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [
        action, { id: 2, x: box.x + box.width / 2, y: box.y + box.height / 2 },
      ] });
      await expect(game).toHaveAttribute('data-controlled-action', name.toLowerCase());
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await expect(snowballPrompt(page)).toContainText('EMPTY');
      await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeHidden();
    });
    test('holds Duck and taps Dive', async ({ page, browserName }) => {
      test.skip(browserName !== 'chromium', 'Uses CDP for a held touch');
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      await startWinterCourt(page, mode);
      const game = page.locator('#game');
      const duck = (await page.getByRole('button', { name: 'Duck', exact: true }).boundingBox())!;
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: duck.x + duck.width / 2, y: duck.y + duck.height / 2 }],
      });
      await expect(game).toHaveAttribute('data-controlled-action', 'duck');
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await expect(game).not.toHaveAttribute('data-controlled-action', 'duck');
      await page.getByRole('button', { name: 'Dive', exact: true }).tap();
      await expect(game).toHaveAttribute('data-controlled-action', 'dodge');
      await expect(page.getByRole('button', { name: 'Dive', exact: true })).toBeEnabled();
    });

    test('action taps pack, movement interrupts, and attempting while moving explains how to retry', async ({ page, browserName }, info) => {
      test.skip(browserName !== 'chromium', 'Uses CDP touch input for a movement drag');
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      const mirrored = mode === 'snowball-teams';
      if (mirrored) await page.addInitScript(() => {
        localStorage.setItem('cryptball-preferences', JSON.stringify({ leftHanded: true }));
      });
      await startWinterCourt(page, mode);
      const prompt = snowballPrompt(page);
      const game = page.locator('#game');
      const bounds = (await page.locator('canvas:not([data-diorama])').boundingBox())!;
      const action = { id: 2, x: bounds.x + bounds.width * (mirrored ? .27 : .73), y: bounds.y + bounds.height * .54 };
      const actionTap = () => page.touchscreen.tap(action.x, action.y);
      await expect(game).toHaveAttribute('data-left-handed', String(mirrored));

      const half = mirrored ? 'LEFT' : 'RIGHT';
      await expect(prompt).toBeVisible();
      await expect(prompt).toContainText(`${half} SIDE · DRAG TO AIM · TAP TO THROW`);
      await actionTap();
      await expect(prompt).toContainText(`EMPTY · STOP · TAP ${half} TO PACK`);

      await actionTap();
      await expect(prompt).toHaveText(packing);
      const move = { id: 1, x: bounds.x + bounds.width * (mirrored ? .82 : .18), y: bounds.y + bounds.height * .55 };
      const drag = { ...move, y: move.y + 70 };
      const yBefore = await game.getAttribute('data-player-y');
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [move] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [drag] });
      await expect.poll(() => game.getAttribute('data-player-y')).not.toBe(yBefore);
      await expect(prompt).toContainText('SPRINTING');
      await expect(prompt).toHaveText(empty);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [drag, action] });
      const movingTick = Number(await game.getAttribute('data-tick'));
      await expect.poll(async () => Number(await game.getAttribute('data-tick'))).toBeGreaterThan(movingTick + 6);
      await expect(prompt).toHaveText(empty);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await active(page);
      await expect(prompt).toHaveText(empty);

      await actionTap();
      await expect(prompt).toHaveText(packing);
      await page.screenshot({ path: info.outputPath('touch-packing.png') });
      await expect(prompt).toContainText(`TAP ${half} AGAIN TO THROW`);
      await expect(game).toHaveAttribute('data-charging', 'false');
      await page.screenshot({ path: info.outputPath('touch-ready.png') });
    });
  });
}

test('Snowball practice fake keeps the packed ball through mouse release', async ({ page }) => {
  await page.goto('/games/cryptball/?sport=snowball');
  await page.getByRole('button', { name: 'Practice', exact: true }).click();
  await page.getByRole('button', { name: 'Begin', exact: true }).click();
  await active(page);
  const game = page.locator('#game');
  await page.mouse.move(770, 380);
  await page.mouse.down();
  await expect(game).toHaveAttribute('data-charging', 'true');
  await page.keyboard.press('f');
  await expect(game).toHaveAttribute('data-charging', 'false');
  await page.mouse.up();
  await expect(game).toHaveAttribute('data-controlled-action', 'ready');
  await expect(snowballPrompt(page)).toContainText('MOUSE AIMS · CLICK TO THROW');
  await page.mouse.click(770, 380);
  await expect(game).toHaveAttribute('data-controlled-action', 'empty');
});

test('Snowball mouse dive carries a charge and throws on release', async ({ page }) => {
  await page.goto('/games/cryptball/?sport=snowball');
  await page.getByRole('button', { name: 'Practice', exact: true }).click();
  await page.getByRole('button', { name: 'Begin', exact: true }).click();
  await active(page);
  const game = page.locator('#game');
  await page.mouse.move(610, 380);
  await page.mouse.down();
  await expect(game).toHaveAttribute('data-charging', 'true');
  await page.mouse.down({ button: 'right' });
  await expect(game).toHaveAttribute('data-controlled-action', 'dodge');
  await page.mouse.up({ button: 'right' });
  await page.mouse.up();
  await expect(game).toHaveAttribute('data-controlled-action', 'empty');
});

for (const mode of ['snowball', 'snowball-teams'] as const) {
  for (const [key, move] of [['k', 'slide'], ['q', 'jump']] as const) {
    test(`${mode} releases a moving ${move} throw and spends the shared cooldown`, async ({ page }) => {
      await startWinterCourt(page, mode);
      const game = page.locator('#game');
      await page.keyboard.down('j');
      await expect(game).toHaveAttribute('data-charging', 'true');
      await page.keyboard.press(key);
      await expect(game).toHaveAttribute('data-controlled-action', move);
      await page.keyboard.up('j');
      await expect(snowballPrompt(page)).toContainText('EMPTY');
      await expect(page.locator('#move-hud [data-move=dive]')).toContainText(/\d+\.\ds/i);
      await page.keyboard.press('Space');
      await expect(game).not.toHaveAttribute('data-controlled-action', 'dodge');
    });
  }
}

test.describe('Snowball 4v4 portrait touch', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  for (const leftHanded of [false, true]) {
    test(`the roster stays clear of both thumb buttons (left-handed ${leftHanded})`, async ({ page }) => {
      await page.addInitScript(leftHanded => localStorage.setItem('cryptball-preferences',
        JSON.stringify({ leftHanded, snowballTeamFollow: true })), leftHanded);
      await page.goto('/games/cryptball/?sport=snowball');
      await page.getByRole('button', { name: 'Single player', exact: true }).click();
      await page.getByRole('button', { name: 'Teams', exact: true }).click();
      await page.getByRole('button', { name: 'Begin', exact: true }).click();
      await page.locator('#portrait-continue').click();
      await active(page);
      await expect(page.locator('canvas:not([data-diorama])')).toHaveAttribute('data-camera-mode', 'follow');
      await expect(page.locator('#move-hud')).toBeHidden();
      const roster = page.locator('.mode-roster');
      await expect(roster.locator('span')).toHaveCount(8);
      const area = (await roster.boundingBox())!;
      for (const name of ['Dive', 'Duck', 'Slide', 'Jump']) {
        const button = (await page.getByRole('button', { name, exact: true }).boundingBox())!;
        expect(area.y + area.height).toBeLessThan(button.y);
      }
    });

    test(`a second thumb can fake without hiding the roster (left-handed ${leftHanded})`, async ({ page, browserName }) => {
      test.skip(browserName !== 'chromium', 'Uses CDP for simultaneous touches');
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      await page.addInitScript(value => localStorage.setItem('cryptball-preferences',
        JSON.stringify({ leftHanded: value })), leftHanded);
      await page.goto('/games/cryptball/?sport=snowball');
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await button('Practice').click();
      await button('Teams').click();
      await button('Begin').click();
      await page.locator('#portrait-continue').click();
      await active(page);
      const game = page.locator('#game');
      const action = { id: 1, x: leftHanded ? 110 : 280, y: 422 };
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [action] });
      await expect(game).toHaveAttribute('data-charging', 'true');
      await expect(button('Fake')).toBeVisible();
      const fake = (await button('Fake').boundingBox())!;
      const roster = (await page.locator('.mode-roster').boundingBox())!;
      expect(roster.y + roster.height).toBeLessThan(fake.y);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [
        action, { id: 2, x: fake.x + fake.width / 2, y: fake.y + fake.height / 2 },
      ] });
      await expect(game).toHaveAttribute('data-charging', 'false');
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await expect(button('Fake')).toBeHidden();
      const half = leftHanded ? 'LEFT' : 'RIGHT';
      await expect(snowballPrompt(page)).toContainText(`${half} SIDE · DRAG TO AIM · TAP TO THROW`);
    });
  }
});
