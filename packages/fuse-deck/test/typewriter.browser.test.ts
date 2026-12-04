import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import type { Browser, Locator, Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { at, fuseDeck, serve } from "./browser-harness.ts";

/** What the typewriter shows: its visual copy without the hidden rest and the caret. */
function shownText(typewriter: Locator): Promise<string> {
  return typewriter.evaluate((element) => {
    const visual = element.querySelector('[aria-hidden="true"]')?.cloneNode(true);
    if (!(visual instanceof HTMLElement)) {
      return "";
    }
    for (const hidden of visual.querySelectorAll(".deck-typewriter-pending, .deck-typewriter-caret")) {
      hidden.remove();
    }
    return visual.textContent;
  });
}

const INSTALLED_AT = new Date("2026-01-01T00:00:00Z");

/**
 * Stops the page's clock, so frames run only through `clock.runFor` and typing advances by the
 * test's time alone. An installed clock keeps flowing with real time until it is paused.
 */
function pauseClock(page: Page): Promise<void> {
  return page.clock.pauseAt(new Date(INSTALLED_AT.getTime() + 60_000));
}

describe("<Typewriter> in a built deck", () => {
  let browser: Browser | undefined;
  let closeServer: (() => Promise<void>) | undefined;
  let deckDir = "";
  let site = "";

  async function openPage(): Promise<Page> {
    if (browser === undefined) {
      throw new Error("Chromium did not launch.");
    }
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.clock.install({ time: INSTALLED_AT });
    return page;
  }

  beforeAll(async () => {
    deckDir = await mkdtemp(path.join(tmpdir(), "fuse-deck-typewriter-"));
    fuseDeck(deckDir, ["create", "."]);
    for (const id of ["stepped", "after", "opening", "block", "texted", "marked"]) {
      fuseDeck(deckDir, ["slides", "add", id, "--layout", "content"]);
    }
    await mkdir(path.join(deckDir, "components"), { recursive: true });
    await writeFile(
      path.join(deckDir, "components/Tag.tsx"),
      [
        'import type { ReactNode } from "react";',
        "",
        "export function Tag({ children }: { readonly children: ReactNode }) {",
        '  return <span className="tag">{children}</span>;',
        "}",
        "",
      ].join("\n")
    );
    // At 10 characters a second, each unit takes 100ms: "Hello " is 6, the <Tag> is 1, " again" is 6.
    await writeFile(
      path.join(deckDir, "slides/stepped.mdx"),
      [
        'import { Tag } from "../components/Tag.tsx";',
        "",
        "# Stepped",
        "",
        "<Step>",
        "<Typewriter speed={10}>Hello <Tag>world</Tag> again</Typewriter>",
        "</Step>",
        "",
      ].join("\n")
    );
    await writeFile(path.join(deckDir, "slides/after.mdx"), "# After\n");
    await writeFile(
      path.join(deckDir, "slides/opening.mdx"),
      ["# Opening", "", "<Typewriter speed={10}>Typed on open</Typewriter>", ""].join("\n")
    );

    // Two steps that each type a multi-line paragraph, with a line below that must never move.
    await writeFile(
      path.join(deckDir, "slides/block.mdx"),
      [
        "# Block",
        "",
        "<Step>",
        "<Typewriter speed={10}>",
        "First line",
        "second line",
        "</Typewriter>",
        "</Step>",
        "<Step>",
        "<Typewriter speed={10}>",
        "Third line",
        "</Typewriter>",
        "</Step>",
        "",
        '<p className="below">Below</p>',
        "",
      ].join("\n")
    );
    await writeFile(
      path.join(deckDir, "slides/texted.mdx"),
      ["# Texted", "", "<Step>", '<Typewriter speed="10">Hello again</Typewriter>', "</Step>", ""].join("\n")
    );

    // "Run " is 4 units, the <mark> holds 4 and " now" 4.
    await writeFile(
      path.join(deckDir, "slides/marked.mdx"),
      [
        "# Marked",
        "",
        "<Step>",
        "<Typewriter speed={10}>Run <mark>fast</mark> now</Typewriter>",
        "</Step>",
        "",
      ].join("\n")
    );

    fuseDeck(deckDir, ["check", "--json"]);
    fuseDeck(deckDir, ["build", "--json"]);

    const server = await serve(path.join(deckDir, "dist"));
    closeServer = server.close;
    site = server.url;
    browser = await chromium.launch();
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    await closeServer?.();
    if (deckDir !== "") {
      await rm(deckDir, { recursive: true, force: true });
    }
  });

  it("types a revealed step a character at a time, shows a component whole, and never moves the layout", async () => {
    const page = await openPage();
    const errors: Array<string> = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${site}#/stepped`);
    const typewriter = page.locator(".deck-typewriter");
    await typewriter.waitFor({ state: "attached" });
    await pauseClock(page);

    await page.keyboard.press("ArrowRight");
    await at(page, "#/stepped/1");
    await page.clock.runFor(400);
    expect(await shownText(typewriter)).toBe("Hel");
    expect(await typewriter.getAttribute("data-typing")).toBe("");
    expect(await typewriter.locator(".deck-typewriter-caret").count()).toBe(1);
    expect(await typewriter.locator(".deck-typewriter-text").textContent()).toBe("Hello world again");
    const heightWhileTyping = (await typewriter.boundingBox())?.height ?? Number.NaN;

    await page.clock.runFor(700);
    expect(await shownText(typewriter)).toBe("Hello world ag");
    expect(await typewriter.locator(".deck-typewriter-pending .tag").count()).toBe(0);

    await page.clock.runFor(2_000);
    expect(await shownText(typewriter)).toBe("Hello world again");
    expect(await typewriter.getAttribute("data-typing")).toBeNull();
    expect(await typewriter.locator(".deck-typewriter-pending, .deck-typewriter-caret").count()).toBe(0);
    // The deck scales its canvas to the window, so a box measures in fractional pixels.
    expect((await typewriter.boundingBox())?.height).toBeCloseTo(heightWhileTyping, 2);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("shows the text whole when the slide is reached from a later one or a deep link", async () => {
    const page = await openPage();
    await page.goto(`${site}#/after`);
    await page.locator("h1", { hasText: "After" }).waitFor();
    await page.keyboard.press("ArrowLeft");
    await at(page, "#/stepped/1");
    const typewriter = page.locator(".deck-typewriter");
    await typewriter.waitFor({ state: "attached" });
    expect(await shownText(typewriter)).toBe("Hello world again");
    expect(await typewriter.getAttribute("data-typing")).toBeNull();

    await page.goto(`${site}#/stepped/1`);
    await page.reload();
    await typewriter.waitFor({ state: "attached" });
    expect(await shownText(typewriter)).toBe("Hello world again");
    await page.close();
  });

  it("types again when its step is hidden and revealed again", async () => {
    const page = await openPage();
    await page.goto(`${site}#/stepped/1`);
    const typewriter = page.locator(".deck-typewriter");
    await typewriter.waitFor({ state: "attached" });
    await pauseClock(page);
    await page.keyboard.press("ArrowLeft");
    await at(page, "#/stepped");
    await page.keyboard.press("ArrowRight");
    await at(page, "#/stepped/1");
    await page.clock.runFor(400);
    expect(await shownText(typewriter)).toBe("Hel");
    await page.close();
  });

  it("types outside any step when the slide opens at its first step", async () => {
    const page = await openPage();
    await page.goto(`${site}#/after`);
    await page.locator("h1", { hasText: "After" }).waitFor();
    await pauseClock(page);
    await page.keyboard.press("ArrowRight");
    await at(page, "#/opening");
    const typewriter = page.locator(".deck-typewriter");
    await typewriter.waitFor({ state: "attached" });
    await page.clock.runFor(400);
    expect(await shownText(typewriter)).toBe("Typ");
    await page.close();
  });

  it("shows the whole text at once under reduced motion", async () => {
    const page = await openPage();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`${site}#/stepped`);
    const typewriter = page.locator(".deck-typewriter");
    await typewriter.waitFor({ state: "attached" });
    await page.keyboard.press("ArrowRight");
    await at(page, "#/stepped/1");
    await page.clock.runFor(400);
    const pending = typewriter.locator(".deck-typewriter-pending").first();
    expect(await pending.evaluate((element) => getComputedStyle(element).visibility)).toBe("visible");
    expect(await typewriter.locator(".deck-typewriter-caret").isVisible()).toBe(false);
    await page.close();
  });

  it("keeps everything below in place from the press that reveals a paragraph to its last character", async () => {
    const page = await openPage();
    await page.goto(`${site}#/block`);
    const below = page.locator(".below");
    await below.waitFor();
    await pauseClock(page);
    const before = (await below.boundingBox())?.y ?? Number.NaN;

    await page.keyboard.press("ArrowRight");
    await at(page, "#/block/1");
    // The first render after the press, before any frame has typed a character.
    expect((await below.boundingBox())?.y).toBeCloseTo(before, 2);
    for (const step of [150, 600, 2_000]) {
      await page.clock.runFor(step);
      expect((await below.boundingBox())?.y).toBeCloseTo(before, 2);
    }
    await page.close();
  });

  it("finishes the text still typing when a key press reveals the next step", async () => {
    const page = await openPage();
    await page.goto(`${site}#/block`);
    await page.locator(".below").waitFor();
    await pauseClock(page);
    await page.keyboard.press("ArrowRight");
    await at(page, "#/block/1");
    await page.clock.runFor(400);
    const [first, second] = await page.locator(".deck-typewriter").all();
    if (first === undefined || second === undefined) {
      throw new Error("The slide renders two typewriters.");
    }
    expect(await shownText(first)).toBe("Fir");

    await page.keyboard.press("ArrowRight");
    await at(page, "#/block/2");
    expect(await shownText(first)).toBe("First line\nsecond line");
    expect(await first.getAttribute("data-typing")).toBeNull();
    await page.clock.runFor(400);
    // A frame queued by the first passage before the press leaves it whole.
    expect(await shownText(first)).toBe("First line\nsecond line");
    expect(await shownText(second)).toBe("Thi");
    await page.close();
  });

  it("reads a speed written as an MDX string attribute as a number", async () => {
    const page = await openPage();
    await page.goto(`${site}#/texted`);
    const typewriter = page.locator(".deck-typewriter");
    await typewriter.waitFor({ state: "attached" });
    await pauseClock(page);
    await page.keyboard.press("ArrowRight");
    await at(page, "#/texted/1");
    await page.clock.runFor(400);
    expect(await shownText(typewriter)).toBe("Hel");
    await page.close();
  });

  it("hides an element the typing has not reached, box included, and marks it while it types", async () => {
    const page = await openPage();
    await page.goto(`${site}#/marked`);
    const typewriter = page.locator(".deck-typewriter");
    await typewriter.waitFor({ state: "attached" });
    await pauseClock(page);
    await page.keyboard.press("ArrowRight");
    await at(page, "#/marked/1");
    const mark = typewriter.locator('[aria-hidden="true"] mark');

    await page.clock.runFor(200);
    expect(await mark.getAttribute("data-typewriter")).toBe("untyped");
    expect(await mark.evaluate((element) => getComputedStyle(element).visibility)).toBe("hidden");

    // The first frame starts the clock, so 650ms in is 624ms of typing: 6 units.
    await page.clock.runFor(450);
    expect(await shownText(typewriter)).toBe("Run fa");
    expect(await mark.getAttribute("data-typewriter")).toBe("typing");
    expect(await mark.evaluate((element) => getComputedStyle(element).visibility)).toBe("visible");

    await page.clock.runFor(400);
    expect(await shownText(typewriter)).toBe("Run fast n");
    expect(await mark.getAttribute("data-typewriter")).toBeNull();
    await page.close();
  });
});
