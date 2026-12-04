import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import type { Browser, Locator, Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { at, fuseDeck, serve } from "./browser-harness.ts";

/** What the typewriter shows: its text without the hidden rest and the caret. */
function shownText(typewriter: Locator): Promise<string> {
  return typewriter.evaluate((element) => {
    const visual = element.cloneNode(true);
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
    for (const id of [
      "stepped",
      "after",
      "opening",
      "block",
      "texted",
      "marked",
      "linked",
      "kerning",
      "ruled",
      "graphemes",
      "headed",
      "still",
      "styled",
      "dynamic",
      "trailing",
    ]) {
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

    // An unreached link must stay out of the tab order.
    await writeFile(
      path.join(deckDir, "slides/linked.mdx"),
      [
        "# Linked",
        "",
        "<Step>",
        '<Typewriter speed={10}>Read the <a href="#/after">details</a></Typewriter>',
        "</Step>",
        "",
      ].join("\n")
    );
    // "A" and "V" kern, and at 90px in a 124px column the pair only fits on one line while shaped together.
    await writeFile(
      path.join(deckDir, "slides/kerning.mdx"),
      [
        "# Kerning",
        "",
        '<p style={{ width: "124px", fontFamily: \'"Times New Roman", "Liberation Serif", serif\', fontSize: "90px", fontKerning: "normal", overflowWrap: "anywhere" }}><Typewriter speed={10}>AV</Typewriter></p>',
        "",
        '<p className="below">Below</p>',
        "",
      ].join("\n")
    );
    await writeFile(
      path.join(deckDir, "slides/ruled.mdx"),
      ["# Ruled", "", "<Step>", "<Typewriter speed={10}>Hi<hr />there</Typewriter>", "</Step>", ""].join("\n")
    );
    await writeFile(
      path.join(deckDir, "slides/graphemes.mdx"),
      ["# Graphemes", "", '<Typewriter speed={10}>{"🇳"}{"🇴"}!</Typewriter>', ""].join("\n")
    );
    await writeFile(
      path.join(deckDir, "slides/headed.mdx"),
      [
        "# Headed",
        "",
        "<Step>",
        "",
        "## <Typewriter speed={10}>Typed heading</Typewriter>",
        "",
        "</Step>",
        "",
      ].join("\n")
    );
    await writeFile(
      path.join(deckDir, "slides/still.mdx"),
      [
        "# Still",
        "",
        "<Typewriter speed={0}>Always present</Typewriter>",
        "",
        "<Typewriter speed={Infinity}>Also present</Typewriter>",
        "",
      ].join("\n")
    );
    await writeFile(
      path.join(deckDir, "styled.css"),
      ".highlight { background-color: rgb(255, 0, 0); }\n.highlight[data-typewriter] { background-color: transparent; }\n"
    );
    await writeFile(
      path.join(deckDir, "slides/styled.mdx"),
      [
        'import "../styled.css";',
        "",
        "# Styled",
        "",
        '<Typewriter speed={10}>Read the <mark className="highlight">highlight</mark>.</Typewriter>',
        "",
      ].join("\n")
    );
    await writeFile(
      path.join(deckDir, "components/SpeedControl.tsx"),
      [
        'import { useState } from "react";',
        'import { Typewriter } from "@elmeragroup/fuse-deck/components";',
        "",
        "export function SpeedControl() {",
        "  const [speed, setSpeed] = useState(10);",
        "  return (",
        "    <>",
        "      <Typewriter speed={speed}>AB</Typewriter>",
        '      <button type="button" className="faster" onClick={() => setSpeed(20)}>Faster</button>',
        "    </>",
        "  );",
        "}",
        "",
      ].join("\n")
    );
    await writeFile(
      path.join(deckDir, "slides/dynamic.mdx"),
      [
        'import { SpeedControl } from "../components/SpeedControl.tsx";',
        "",
        "# Dynamic",
        "",
        "<SpeedControl />",
        "",
      ].join("\n")
    );
    await writeFile(
      path.join(deckDir, "slides/trailing.mdx"),
      ["# Trailing", "", '<Typewriter speed={10}>Hi{""}</Typewriter>', ""].join("\n")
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
    // The text is in the document once, its untyped rest hidden in place.
    expect(await typewriter.textContent()).toBe("Hello world again");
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
    expect(await shownText(typewriter)).toBe("Hello world again");
    expect(await typewriter.getAttribute("data-typing")).toBeNull();
    expect(
      await typewriter.locator(".deck-typewriter-pending, .deck-typewriter-caret, [data-typewriter]").count()
    ).toBe(0);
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
    const mark = typewriter.locator("mark");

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

  it("renders and types where Intl.Segmenter is missing", async () => {
    const page = await openPage();
    const errors: Array<string> = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() => {
      Object.defineProperty(Intl, "Segmenter", { configurable: true, value: undefined });
    });
    await pauseClock(page);
    await page.goto(`${site}#/opening`);
    const typewriter = page.locator(".deck-typewriter");
    await typewriter.waitFor({ state: "attached" });
    await page.clock.runFor(400);
    expect(await shownText(typewriter)).toBe("Typ");
    expect(errors).toEqual([]);
    await page.close();
  });

  it("renders its children once, keeps an unreached link out of the tab order, and is busy while it types", async () => {
    const page = await openPage();
    await pauseClock(page);
    await page.goto(`${site}#/linked`);
    const typewriter = page.locator(".deck-typewriter");
    await typewriter.waitFor({ state: "attached" });
    await page.keyboard.press("ArrowRight");
    await at(page, "#/linked/1");
    await page.clock.runFor(200);
    expect(await page.locator("a", { hasText: "details" }).count()).toBe(1);
    expect(await typewriter.getAttribute("aria-busy")).toBe("true");
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.closest(".deck-typewriter") ?? null)).toBeNull();

    await page.clock.runFor(3_000);
    expect(await shownText(typewriter)).toBe("Read the details");
    expect(await typewriter.getAttribute("aria-busy")).toBeNull();
    await page.close();
  });

  it("keeps a kerned pair on one line while it types, with the caret at the cut", async () => {
    const page = await openPage();
    await pauseClock(page);
    await page.goto(`${site}#/kerning`);
    const below = page.locator(".below");
    await below.waitFor();
    const typewriter = page.locator(".deck-typewriter");
    const before = (await below.boundingBox())?.y ?? Number.NaN;
    await page.clock.runFor(150);
    expect(await shownText(typewriter)).toBe("A");
    expect((await below.boundingBox())?.y).toBeCloseTo(before, 2);

    // On the scaled canvas, the caret's left edge sits on the first untyped character.
    const { caret, cut } = await typewriter.evaluate((element) => {
      const pending = element.querySelector(".deck-typewriter-pending");
      const range = document.createRange();
      if (pending !== null) {
        range.selectNodeContents(pending);
      }
      const cutRect = range.getClientRects()[0];
      const caretRect = element.querySelector(".deck-typewriter-caret")?.getBoundingClientRect();
      return {
        caret:
          caretRect === undefined ? null : { x: caretRect.left, y: caretRect.top + caretRect.height / 2 },
        cut: cutRect === undefined ? null : { x: cutRect.left, y: cutRect.top + cutRect.height / 2 },
      };
    });
    expect(caret?.x).toBeCloseTo(cut?.x ?? Number.NaN, 0);
    expect(caret?.y).toBeCloseTo(cut?.y ?? Number.NaN, 0);
    await page.close();
  });

  it("keeps a component mounted across its reveal and marks an empty element it has not reached", async () => {
    const page = await openPage();
    await page.goto(`${site}#/stepped`);
    const typewriter = page.locator(".deck-typewriter");
    await typewriter.waitFor({ state: "attached" });
    await pauseClock(page);
    const tag = await typewriter.locator(".tag").first().elementHandle();
    await page.keyboard.press("ArrowRight");
    await at(page, "#/stepped/1");
    await page.clock.runFor(3_000);
    expect(await shownText(typewriter)).toBe("Hello world again");
    expect(await tag.evaluate((element) => element.isConnected)).toBe(true);
    await page.close();

    // A paused clock holds the deck's deferred slide change, so each slide opens in its own page.
    const ruledPage = await openPage();
    await pauseClock(ruledPage);
    await ruledPage.goto(`${site}#/ruled`);
    const ruled = ruledPage.locator(".deck-typewriter");
    await ruled.waitFor({ state: "attached" });
    await ruledPage.keyboard.press("ArrowRight");
    await at(ruledPage, "#/ruled/1");
    await ruledPage.clock.runFor(150);
    const rule = ruled.locator("hr").first();
    expect(await rule.getAttribute("data-typewriter")).toBe("untyped");
    expect(await rule.evaluate((element) => getComputedStyle(element).visibility)).toBe("hidden");
    await ruledPage.clock.runFor(2_000);
    expect(await rule.getAttribute("data-typewriter")).toBeNull();
    await ruledPage.close();
  });

  it("shows the text whole when the slide is reached backward or a step is reached by an address jump", async () => {
    const page = await openPage();
    await pauseClock(page);
    await page.goto(`${site}#/block`);
    await page.locator(".below").waitFor();
    await page.keyboard.press("ArrowLeft");
    await at(page, "#/opening");
    const opening = page.locator(".deck-typewriter");
    await opening.waitFor({ state: "attached" });
    expect(await shownText(opening)).toBe("Typed on open");
    expect(await opening.getAttribute("data-typing")).toBeNull();
    await page.close();

    const jumped = await openPage();
    await pauseClock(jumped);
    await jumped.goto(`${site}#/block`);
    await jumped.locator(".below").waitFor();
    await jumped.evaluate(() => {
      location.hash = "#/block/2";
    });
    await jumped.locator(".deck-step[data-revealed]").nth(1).waitFor({ state: "attached" });
    const [first, second] = await jumped.locator(".deck-typewriter").all();
    if (first === undefined || second === undefined) {
      throw new Error("The slide renders two typewriters.");
    }
    expect(await shownText(first)).toBe("First line\nsecond line");
    expect(await shownText(second)).toBe("Third line");
    await jumped.close();
  });

  it("shows the text whole for an unusable speed, under reduced motion, and after a pass completes", async () => {
    const page = await openPage();
    await pauseClock(page);
    await page.goto(`${site}#/still`);
    const still = page.locator(".deck-typewriter");
    await still.nth(1).waitFor({ state: "attached" });
    expect(await shownText(still.nth(0))).toBe("Always present");
    expect(await shownText(still.nth(1))).toBe("Also present");
    await page.close();

    const changed = await openPage();
    await pauseClock(changed);
    await changed.goto(`${site}#/dynamic`);
    const dynamic = changed.locator(".deck-typewriter");
    await dynamic.waitFor({ state: "attached" });
    // A Typewriter imported from the package's components types like the built-in one.
    await changed.clock.runFor(150);
    expect(await shownText(dynamic)).toBe("A");
    expect(await dynamic.getAttribute("data-typing")).toBe("");
    await changed.clock.runFor(100);
    expect(await shownText(dynamic)).toBe("AB");
    await changed.locator(".faster").evaluate((element) => {
      if (element instanceof HTMLElement) {
        element.click();
      }
    });
    await changed.clock.runFor(48);
    expect(await shownText(dynamic)).toBe("AB");
    expect(await dynamic.getAttribute("data-typing")).toBeNull();
    await changed.close();

    const reduced = await openPage();
    await reduced.emulateMedia({ reducedMotion: "reduce" });
    await pauseClock(reduced);
    await reduced.goto(`${site}#/styled`);
    const mark = reduced.locator(".deck-typewriter mark");
    await mark.waitFor({ state: "attached" });
    expect(await mark.getAttribute("data-typewriter")).toBeNull();
    expect(await mark.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(
      "rgb(255, 0, 0)"
    );
    await reduced.close();
  });

  it("types a grapheme split across text children as one character", async () => {
    const page = await openPage();
    await pauseClock(page);
    await page.goto(`${site}#/graphemes`);
    const typewriter = page.locator(".deck-typewriter");
    await typewriter.waitFor({ state: "attached" });
    await page.clock.runFor(150);
    expect(await shownText(typewriter)).toBe("🇳🇴");
    await page.close();
  });

  it("enters a step that holds a typed heading without travel or blur", async () => {
    const page = await openPage();
    await page.goto(`${site}#/headed`);
    const step = page.locator(".deck-step");
    await step.waitFor({ state: "attached" });
    expect(await step.locator("h2 > .deck-typewriter").count()).toBe(1);
    expect(
      await step.evaluate((element) => {
        const style = getComputedStyle(element);
        return { translate: style.translate, filter: style.filter };
      })
    ).toEqual({ translate: "none", filter: "none" });
    await page.close();
  });

  it("leaves no caret behind after typing up to an empty text child", async () => {
    const page = await openPage();
    await pauseClock(page);
    await page.goto(`${site}#/trailing`);
    const typewriter = page.locator(".deck-typewriter");
    await typewriter.waitFor({ state: "attached" });
    await page.clock.runFor(2_000);
    expect(await shownText(typewriter)).toBe("Hi");
    expect(await typewriter.locator(".deck-typewriter-caret").count()).toBe(0);
    await page.close();
  });
});
