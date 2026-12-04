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

/** Clicks an element in the page, which a paused clock cannot hold back. */
function click(target: Locator): Promise<void> {
  return target.evaluate((element) => {
    if (element instanceof HTMLElement) {
      element.click();
    }
  });
}

/**
 * Where the caret's left edge is, and where the first untyped character starts: a collapsed range
 * at the start of the first text node inside a hidden rest.
 */
function caretAndCut(typewriter: Locator): Promise<{ readonly caret: number; readonly cut: number }> {
  return typewriter.evaluate((element) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) =>
        node.textContent !== "" && node.parentElement?.closest(".deck-typewriter-pending") !== null
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_SKIP,
    });
    const text = walker.nextNode();
    const range = document.createRange();
    if (text !== null) {
      range.setStart(text, 0);
      range.collapse(true);
    }
    return {
      caret: element.querySelector(".deck-typewriter-caret")?.getBoundingClientRect().left ?? Number.NaN,
      cut: range.getClientRects()[0]?.left ?? Number.NaN,
    };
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

/** A file the deck holds, by its path in the deck, and its lines. */
type DeckFile = { readonly path: string; readonly lines: readonly string[] };

/** A slide, by its id, and the lines of its MDX source. */
type Slide = { readonly id: string; readonly lines: readonly string[] };

/** The components and stylesheets the slides import. */
const FILES: readonly DeckFile[] = [
  {
    path: "components/Tag.tsx",
    lines: [
      'import type { ReactNode } from "react";',
      "",
      "export function Tag({ children }: { readonly children: ReactNode }) {",
      '  return <span className="tag">{children}</span>;',
      "}",
      "",
    ],
  },
  {
    path: "styled.css",
    lines: [
      ".highlight { background-color: rgb(255, 0, 0); }",
      ".highlight[data-typewriter] { background-color: transparent; }",
      "",
    ],
  },
  {
    path: "components/SpeedControl.tsx",
    lines: [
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
    ],
  },
  { path: "flexed.css", lines: [".flexed { display: flex; gap: 40px; }", ""] },
  {
    path: "components/Speeds.tsx",
    lines: [
      'import { useState } from "react";',
      'import { Typewriter } from "@elmeragroup/fuse-deck/components";',
      "",
      "export function Speeds() {",
      "  const [speed, setSpeed] = useState(10);",
      "  return (",
      "    <>",
      "      <Typewriter speed={speed}>ABCDEFGHIJ</Typewriter>",
      '      <button type="button" className="faster" onClick={() => setSpeed(20)}>Faster</button>',
      '      <button type="button" className="stop" onClick={() => setSpeed(0)}>Stop</button>',
      '      <button type="button" className="slower" onClick={() => setSpeed(10)}>Slower</button>',
      "    </>",
      "  );",
      "}",
      "",
    ],
  },
  {
    path: "components/Shown.tsx",
    lines: [
      "export function Shown() {",
      '  return <a href="#/after" className="shown" style={{ visibility: "visible" }}>Shown</a>;',
      "}",
      "",
    ],
  },
  { path: "components/Nothing.tsx", lines: ["export function Nothing() {", "  return null;", "}", ""] },
  {
    path: "components/Keyed.tsx",
    lines: [
      'import { useState } from "react";',
      'import { Typewriter } from "@elmeragroup/fuse-deck/components";',
      "",
      "function Item({ name }: { readonly name: string }) {",
      "  const [count, setCount] = useState(0);",
      '  return <button type="button" className="item" onClick={() => setCount(count + 1)}>{`${name}:${String(count)}`}</button>;',
      "}",
      "",
      "export function Keyed() {",
      "  const [reversed, setReversed] = useState(false);",
      "  return (",
      "    <>",
      "      <Typewriter speed={0}>",
      '        {(reversed ? ["B", "A"] : ["A", "B"]).map((name) => <Item key={name} name={name} />)}',
      "      </Typewriter>",
      '      <button type="button" className="reverse" onClick={() => setReversed(!reversed)}>Reverse</button>',
      "    </>",
      "  );",
      "}",
      "",
    ],
  },
  {
    path: "components/Growing.tsx",
    lines: [
      'import { useState } from "react";',
      'import { Typewriter } from "@elmeragroup/fuse-deck/components";',
      "",
      "export function Growing() {",
      "  const [grown, setGrown] = useState(false);",
      "  return (",
      "    <>",
      '      <Typewriter speed={10}>{grown ? "Status: ready to publish" : "Status: ready"}</Typewriter>',
      '      <button type="button" className="grow" onClick={() => setGrown(true)}>Grow</button>',
      "    </>",
      "  );",
      "}",
      "",
    ],
  },
  {
    path: "components/Logo.tsx",
    lines: [
      "export function Logo() {",
      '  return <svg width="160" height="40"><rect width="160" height="40" /></svg>;',
      "}",
      "",
    ],
  },
];

/** The deck's slides after its cover, in order. */
const SLIDES: readonly Slide[] = [
  // At 10 characters a second, each unit takes 100ms: "Hello " is 6, the <Tag> is 1, " again" is 6.
  {
    id: "stepped",
    lines: [
      'import { Tag } from "../components/Tag.tsx";',
      "",
      "# Stepped",
      "",
      "<Step>",
      "<Typewriter speed={10}>Hello <Tag>world</Tag> again</Typewriter>",
      "</Step>",
      "",
    ],
  },
  { id: "after", lines: ["# After", ""] },
  { id: "opening", lines: ["# Opening", "", "<Typewriter speed={10}>Typed on open</Typewriter>", ""] },
  // Two steps that each type a multi-line paragraph, with a line below that must never move.
  {
    id: "block",
    lines: [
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
    ],
  },
  {
    id: "texted",
    lines: ["# Texted", "", "<Step>", '<Typewriter speed="10">Hello again</Typewriter>', "</Step>", ""],
  },
  // "Run " is 4 units, the <mark> holds 4 and " now" 4.
  {
    id: "marked",
    lines: [
      "# Marked",
      "",
      "<Step>",
      "<Typewriter speed={10}>Run <mark>fast</mark> now</Typewriter>",
      "</Step>",
      "",
    ],
  },
  // An unreached link must stay out of the tab order.
  {
    id: "linked",
    lines: [
      "# Linked",
      "",
      "<Step>",
      '<Typewriter speed={10}>Read the <a href="#/after">details</a></Typewriter>',
      "</Step>",
      "",
    ],
  },
  // "A" and "V" kern, and at 90px in a 124px column the pair only fits on one line while shaped together.
  {
    id: "kerning",
    lines: [
      "# Kerning",
      "",
      '<p style={{ width: "124px", fontFamily: \'"Times New Roman", "Liberation Serif", serif\', fontSize: "90px", fontKerning: "normal", overflowWrap: "anywhere" }}><Typewriter speed={10}>AV</Typewriter></p>',
      "",
      '<p className="below">Below</p>',
      "",
    ],
  },
  {
    id: "ruled",
    lines: ["# Ruled", "", "<Step>", "<Typewriter speed={10}>Hi<hr />there</Typewriter>", "</Step>", ""],
  },
  { id: "graphemes", lines: ["# Graphemes", "", '<Typewriter speed={10}>{"🇳"}{"🇴"}!</Typewriter>', ""] },
  {
    id: "headed",
    lines: [
      "# Headed",
      "",
      "<Step>",
      "",
      "## <Typewriter speed={10}>Typed heading</Typewriter>",
      "",
      "</Step>",
      "",
    ],
  },
  {
    id: "still",
    lines: [
      "# Still",
      "",
      "<Typewriter speed={0}>Always present</Typewriter>",
      "",
      "<Typewriter speed={Infinity}>Also present</Typewriter>",
      "",
    ],
  },
  {
    id: "styled",
    lines: [
      'import "../styled.css";',
      "",
      "# Styled",
      "",
      '<Typewriter speed={10}>Read the <mark className="highlight">highlight</mark>.</Typewriter>',
      "",
    ],
  },
  {
    id: "dynamic",
    lines: [
      'import { SpeedControl } from "../components/SpeedControl.tsx";',
      "",
      "# Dynamic",
      "",
      "<SpeedControl />",
      "",
    ],
  },
  { id: "trailing", lines: ["# Trailing", "", '<Typewriter speed={10}>Hi{""}</Typewriter>', ""] },
  {
    id: "flexed",
    lines: [
      'import "../flexed.css";',
      "",
      "# Flexed",
      "",
      '<Typewriter className="flexed" speed={10}>ALPHABET<em className="witness">Next</em></Typewriter>',
      "",
    ],
  },
  {
    id: "speeds",
    lines: ['import { Speeds } from "../components/Speeds.tsx";', "", "# Speeds", "", "<Speeds />", ""],
  },
  { id: "bare", lines: ["# Bare", "", "<Typewriter speed>Whole on arrival</Typewriter>", ""] },
  {
    id: "symbolic",
    lines: ["# Symbolic", "", '<Typewriter speed={Symbol("fast")}>Whole on arrival</Typewriter>', ""],
  },
  {
    id: "visible",
    lines: [
      'import { Shown } from "../components/Shown.tsx";',
      "",
      "# Visible",
      "",
      '<Typewriter speed={10}>Wait <Shown /> <a href="#/after" className="host" style={{ visibility: "visible" }}>Go</a> <span className="kept" inert>kept</span></Typewriter>',
      "",
    ],
  },
  {
    id: "centered",
    lines: [
      "# Centered",
      "",
      '<Typewriter speed={10}><p style={{ width: "480px", textAlign: "center" }}>Centered</p></Typewriter>',
      "",
    ],
  },
  { id: "rtl", lines: ["# RTL", "", '<p dir="rtl"><Typewriter speed={10}>שלום עולם</Typewriter></p>', ""] },
  {
    id: "nothing",
    lines: [
      'import { Nothing } from "../components/Nothing.tsx";',
      "",
      "# Nothing",
      "",
      "<Typewriter speed={10}>AB<Nothing />CD</Typewriter>",
      "",
    ],
  },
  {
    id: "fragmented",
    lines: ["# Fragmented", "", '<Typewriter speed={10}>{"🇳"}<>{"🇴"}</>!</Typewriter>', ""],
  },
  { id: "emptied", lines: ["# Emptied", "", "<Typewriter speed={10}>AB<></></Typewriter>", ""] },
  {
    id: "textarea",
    lines: [
      "# Textarea",
      "",
      "<Typewriter speed={10}>Type: <textarea>Default response</textarea></Typewriter>",
      "",
    ],
  },
  {
    id: "drawn",
    lines: [
      "# Drawn",
      "",
      '<Typewriter speed={10}><svg width="300" height="100"><text x="0" y="60" fontSize="50">Text</text></svg></Typewriter>',
      "",
    ],
  },
  {
    id: "keyed",
    lines: ['import { Keyed } from "../components/Keyed.tsx";', "", "# Keyed", "", "<Keyed />", ""],
  },
  // A link inside an SVG that makes itself visible, which an HTML inert attribute on the SVG would not stop.
  {
    id: "diagram",
    lines: [
      "# Diagram",
      "",
      '<Typewriter speed={10}>Wait <svg width="200" height="100"><a className="diagram-link" href="#/after" visibility="visible"><text y="50">Details</text></a></svg></Typewriter>',
      "",
    ],
  },
  {
    id: "growing",
    lines: ['import { Growing } from "../components/Growing.tsx";', "", "# Growing", "", "<Growing />", ""],
  },
  // A column as narrow as its longest word, so the space between the words is a soft wrap.
  {
    id: "wrapped",
    lines: [
      "# Wrapped",
      "",
      '<p style={{ width: "min-content" }}><Typewriter speed={10}>Hello world</Typewriter></p>',
      "",
    ],
  },
  {
    id: "logo",
    lines: [
      'import { Logo } from "../components/Logo.tsx";',
      "",
      "# Logo",
      "",
      "<Typewriter speed={10}><Logo /> Next</Typewriter>",
      "",
    ],
  },
  {
    id: "drawn-rtl",
    lines: [
      "# Drawn RTL",
      "",
      '<p dir="rtl"><Typewriter speed={10}><svg width="160" height="40"><rect width="160" height="40" /></svg> التالي</Typewriter></p>',
      "",
    ],
  },
];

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
    for (const { id } of SLIDES) {
      fuseDeck(deckDir, ["slides", "add", id, "--layout", "content"]);
    }
    await mkdir(path.join(deckDir, "components"), { recursive: true });
    await Promise.all([
      ...FILES.map(({ path: file, lines }) => writeFile(path.join(deckDir, file), lines.join("\n"))),
      ...SLIDES.map(({ id, lines }) =>
        writeFile(path.join(deckDir, "slides", `${id}.mdx`), lines.join("\n"))
      ),
    ]);

    // The build compiles every slide and fails on one that does not compile, as `check` would.
    fuseDeck(deckDir, ["build", "--json"]);

    const server = await serve(path.join(deckDir, "dist"));
    closeServer = server.close;
    site = server.url;
    browser = await chromium.launch();
    // 28 CLI spawns plus a build take well past a minute on a CI runner.
  }, 180_000);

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

  it("keeps a flex sibling in place while the text before it types", async () => {
    const page = await openPage();
    await pauseClock(page);
    await page.goto(`${site}#/flexed`);
    const typewriter = page.locator(".deck-typewriter");
    const witness = typewriter.locator(".witness");
    await witness.waitFor({ state: "attached" });
    const before = (await witness.boundingBox())?.x ?? Number.NaN;
    // Text measures in fractional pixels as it splits; an untyped item of its own moves the sibling by its gap.
    for (const step of [150, 300, 2_000]) {
      await page.clock.runFor(step);
      expect((await witness.boundingBox())?.x).toBeCloseTo(before, 1);
    }
    expect(await shownText(typewriter)).toBe("ALPHABETNext");
    await page.close();
  });

  it("keeps the typed prefix on a speed change and finishes the pass for an unusable speed or reduced motion", async () => {
    const page = await openPage();
    await pauseClock(page);
    await page.goto(`${site}#/speeds`);
    const typewriter = page.locator(".deck-typewriter");
    await typewriter.waitFor({ state: "attached" });
    await page.clock.runFor(350);
    expect(await shownText(typewriter)).toBe("ABC");
    await click(page.locator(".faster"));
    await page.clock.runFor(48);
    expect(await shownText(typewriter)).toMatch(/^ABC/);
    await click(page.locator(".stop"));
    await page.clock.runFor(48);
    expect(await shownText(typewriter)).toBe("ABCDEFGHIJ");
    expect(await typewriter.getAttribute("data-typing")).toBeNull();
    await click(page.locator(".slower"));
    await page.clock.runFor(48);
    expect(await shownText(typewriter)).toBe("ABCDEFGHIJ");
    expect(await typewriter.getAttribute("data-typing")).toBeNull();
    await page.close();

    const moved = await openPage();
    await pauseClock(moved);
    await moved.goto(`${site}#/opening`);
    const opening = moved.locator(".deck-typewriter");
    await opening.waitFor({ state: "attached" });
    await moved.clock.runFor(350);
    expect(await shownText(opening)).toBe("Typ");
    await moved.emulateMedia({ reducedMotion: "reduce" });
    await moved.locator(".deck-typewriter:not([data-typing])").waitFor({ state: "attached" });
    // The page marks the media change, so the frames below run after the deck has seen it.
    await moved.evaluate(() => {
      matchMedia("(prefers-reduced-motion: reduce)").addEventListener(
        "change",
        () => {
          document.documentElement.dataset.motionRestored = "";
        },
        { once: true }
      );
    });
    await moved.emulateMedia({ reducedMotion: "no-preference" });
    await moved.locator("html[data-motion-restored]").waitFor({ state: "attached" });
    await moved.clock.runFor(48);
    expect(await shownText(opening)).toBe("Typed on open");
    expect(await opening.getAttribute("data-typing")).toBeNull();
    await moved.close();
  });

  it("shows the text whole for a bare speed attribute or a speed that is not a number or string", async () => {
    for (const id of ["bare", "symbolic"]) {
      const page = await openPage();
      const errors: Array<string> = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await pauseClock(page);
      await page.goto(`${site}#/${id}`);
      const typewriter = page.locator(".deck-typewriter");
      await typewriter.waitFor({ state: "attached" });
      expect(await shownText(typewriter)).toBe("Whole on arrival");
      expect(await typewriter.getAttribute("data-typing")).toBeNull();
      expect(errors).toEqual([]);
      await page.close();
    }
  });

  it("keeps an unreached link out of the tab order even when it makes itself visible, and keeps an author's inert", async () => {
    const page = await openPage();
    await pauseClock(page);
    await page.goto(`${site}#/visible`);
    const typewriter = page.locator(".deck-typewriter");
    await typewriter.waitFor({ state: "attached" });
    await page.clock.runFor(150);
    expect(await shownText(typewriter)).toBe("W");
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.closest(".deck-typewriter") ?? null)).toBeNull();
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.closest(".deck-typewriter") ?? null)).toBeNull();

    await page.clock.runFor(3_000);
    expect(await shownText(typewriter)).toBe("Wait Shown Go kept");
    expect(await typewriter.locator(".host").getAttribute("inert")).toBeNull();
    expect(await typewriter.locator(".kept").getAttribute("inert")).toBe("");
    await page.close();
  });

  it("puts the caret on the first untyped character in centred and right-to-left text and past a component with no box", async () => {
    // The centred paragraph is measured before any character types, when the whole paragraph is
    // untyped, and after the slide's web fonts have loaded and moved its text.
    const centered = await openPage();
    await pauseClock(centered);
    await centered.goto(`${site}#/centered`);
    const paragraph = centered.locator(".deck-typewriter");
    await paragraph.locator(".deck-typewriter-caret").waitFor({ state: "attached" });
    await centered.evaluate(() => document.fonts.ready.then(() => undefined));
    const start = await caretAndCut(paragraph);
    expect(Math.abs(start.caret - start.cut)).toBeLessThan(1);
    await centered.close();

    for (const id of ["rtl", "nothing"]) {
      const page = await openPage();
      await pauseClock(page);
      await page.goto(`${site}#/${id}`);
      const typewriter = page.locator(".deck-typewriter");
      await typewriter.locator(".deck-typewriter-caret").waitFor({ state: "attached" });
      await page.clock.runFor(250);
      const { caret, cut } = await caretAndCut(typewriter);
      expect(Math.abs(caret - cut), id).toBeLessThan(1);
      await page.close();
    }
  });

  it("types through fragments as if their children stood in their place", async () => {
    const page = await openPage();
    await pauseClock(page);
    await page.goto(`${site}#/fragmented`);
    const typewriter = page.locator(".deck-typewriter");
    await typewriter.waitFor({ state: "attached" });
    await page.clock.runFor(150);
    expect(await shownText(typewriter)).toBe("🇳🇴");
    await page.close();

    const emptied = await openPage();
    await pauseClock(emptied);
    await emptied.goto(`${site}#/emptied`);
    const rest = emptied.locator(".deck-typewriter");
    await rest.waitFor({ state: "attached" });
    await emptied.clock.runFor(250);
    expect(await shownText(rest)).toBe("AB");
    expect(await rest.getAttribute("data-typing")).toBeNull();
    await emptied.close();
  });

  it("reveals a textarea and an SVG whole, their content untouched", async () => {
    const page = await openPage();
    await pauseClock(page);
    await page.goto(`${site}#/textarea`);
    const textarea = page.locator(".deck-typewriter textarea");
    await textarea.waitFor({ state: "attached" });
    await page.clock.runFor(150);
    expect(await textarea.getAttribute("data-typewriter")).toBe("untyped");
    expect(await textarea.inputValue()).toBe("Default response");
    await page.clock.runFor(2_000);
    expect(await textarea.getAttribute("data-typewriter")).toBeNull();
    expect(await textarea.inputValue()).toBe("Default response");
    await page.close();

    const drawn = await openPage();
    await pauseClock(drawn);
    await drawn.goto(`${site}#/drawn`);
    const text = drawn.locator(".deck-typewriter svg text");
    await text.waitFor({ state: "attached" });
    const width = () =>
      text.evaluate((element) =>
        element instanceof SVGTextElement ? element.getComputedTextLength() : Number.NaN
      );
    const before = await width();
    await drawn.clock.runFor(150);
    expect(await width()).toBeCloseTo(before, 2);
    await drawn.clock.runFor(2_000);
    expect(await width()).toBeCloseTo(before, 2);
    expect(await text.textContent()).toBe("Text");
    await drawn.close();
  });

  it("types nothing again when a press is undone before its slide change commits", async () => {
    const page = await openPage();
    await pauseClock(page);
    await page.goto(`${site}#/opening`);
    const typewriter = page.locator(".deck-typewriter");
    await typewriter.waitFor({ state: "attached" });
    await page.clock.runFor(2_000);
    expect(await shownText(typewriter)).toBe("Typed on open");
    await page.evaluate(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    });
    await page.clock.runFor(100);
    await at(page, "#/opening");
    expect(await shownText(typewriter)).toBe("Typed on open");
    expect(await typewriter.getAttribute("data-typing")).toBeNull();
    await page.close();
  });

  it("keeps a keyed child's state when the children reorder", async () => {
    const page = await openPage();
    await pauseClock(page);
    await page.goto(`${site}#/keyed`);
    const items = page.locator(".deck-typewriter .item");
    await items.first().waitFor({ state: "attached" });
    await click(items.filter({ hasText: "A:0" }));
    await items.filter({ hasText: "A:1" }).waitFor({ state: "attached" });
    await click(page.locator(".reverse"));
    await items.first().filter({ hasText: "B:" }).waitFor({ state: "attached" });
    expect(await items.allTextContents()).toEqual(["B:0", "A:1"]);
    await page.close();
  });

  it("keeps a link inside an unreached SVG out of the tab order and keeps the SVG mounted as it is reached", async () => {
    const page = await openPage();
    await pauseClock(page);
    await page.goto(`${site}#/diagram`);
    const typewriter = page.locator(".deck-typewriter");
    const svg = typewriter.locator("svg");
    await svg.waitFor({ state: "attached" });
    const handle = await svg.elementHandle();
    await page.clock.runFor(150);
    expect(await typewriter.getAttribute("data-typing")).toBe("");
    expect(await svg.getAttribute("data-typewriter")).toBe("untyped");
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.closest(".deck-typewriter") ?? null)).toBeNull();

    await page.clock.runFor(1_000);
    expect(await typewriter.getAttribute("data-typing")).toBeNull();
    expect(await svg.getAttribute("data-typewriter")).toBeNull();
    expect(await handle.evaluate((element) => element.isConnected)).toBe(true);
    // Once reached, the link takes focus again.
    const focused = await typewriter.locator(".diagram-link").evaluate((element) => {
      if (element instanceof SVGElement) {
        element.focus();
      }
      return document.activeElement === element;
    });
    expect(focused).toBe(true);
    await page.close();
  });

  it("keeps the typed prefix when the text grows while it types", async () => {
    const page = await openPage();
    await pauseClock(page);
    await page.goto(`${site}#/growing`);
    const typewriter = page.locator(".deck-typewriter");
    await typewriter.waitFor({ state: "attached" });
    await page.clock.runFor(350);
    expect(await shownText(typewriter)).toBe("Sta");
    await click(page.locator(".grow"));
    await typewriter.filter({ hasText: "to publish" }).waitFor({ state: "attached" });
    await page.clock.runFor(100);
    expect(await shownText(typewriter)).toBe("Stat");
    await page.clock.runFor(3_000);
    expect(await shownText(typewriter)).toBe("Status: ready to publish");
    expect(await typewriter.getAttribute("data-typing")).toBeNull();
    await page.close();
  });

  it("puts the caret on the next line's first character when the cut is a space at a soft wrap", async () => {
    const page = await openPage();
    await pauseClock(page);
    await page.goto(`${site}#/wrapped`);
    const typewriter = page.locator(".deck-typewriter");
    await typewriter.locator(".deck-typewriter-caret").waitFor({ state: "attached" });
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.clock.runFor(550);
    expect(await shownText(typewriter)).toBe("Hello");
    const geometry = await typewriter.evaluate((element) => {
      const shown = element.firstChild;
      const rest = element.querySelector(".deck-typewriter-rest")?.firstChild;
      const caret = element.querySelector(".deck-typewriter-caret");
      if (shown === null || rest === null || rest === undefined || !(caret instanceof HTMLElement)) {
        return null;
      }
      const range = document.createRange();
      range.selectNodeContents(shown);
      const hello = range.getBoundingClientRect();
      range.setStart(rest, 1);
      range.collapse(true);
      const world = range.getBoundingClientRect();
      const box = caret.getBoundingClientRect();
      return {
        hello: hello.bottom,
        world: world.top,
        cut: world.left,
        hidden: caret.hidden,
        caret: box.left,
        middle: (box.top + box.bottom) / 2,
        line: world.bottom,
      };
    });
    if (geometry === null) {
      throw new Error("The fixture expects a typed prefix, an untyped rest and a caret.");
    }
    // The fixture's precondition: "world" wraps below "Hello".
    expect(geometry.world).toBeGreaterThanOrEqual(geometry.hello - 1);
    expect(geometry.hidden).toBe(false);
    expect(Math.abs(geometry.caret - geometry.cut)).toBeLessThan(1);
    expect(geometry.middle).toBeGreaterThan(geometry.world);
    expect(geometry.middle).toBeLessThan(geometry.line);
    await page.close();
  });

  it("puts the caret at the inline start of an unreached component's SVG and of an SVG in right-to-left text", async () => {
    for (const { id, edge } of [
      { id: "drawn-rtl", edge: "right" },
      { id: "logo", edge: "left" },
    ] as const) {
      const page = await openPage();
      await pauseClock(page);
      await page.goto(`${site}#/${id}`);
      const typewriter = page.locator(".deck-typewriter");
      await typewriter.locator(".deck-typewriter-caret").waitFor({ state: "attached" });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      const { caret, start } = await typewriter.evaluate((element, side) => {
        const drawing = element.querySelector("svg")?.getBoundingClientRect();
        return {
          caret: element.querySelector(".deck-typewriter-caret")?.getBoundingClientRect().left ?? Number.NaN,
          start: drawing?.[side] ?? Number.NaN,
        };
      }, edge);
      expect(Math.abs(caret - start), id).toBeLessThan(1);
      await page.close();
    }
  });
});
