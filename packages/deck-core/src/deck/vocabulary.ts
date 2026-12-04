/**
 * Everything a deck author can write: the layouts, the slide frontmatter, the components every
 * slide gets without an import, the deck settings and the CLI verbs. `describe` prints it, and the
 * runtime maps each layout name to its component with `satisfies Record<LayoutName, …>`, so this
 * module holds data only and never imports React or Node.
 */

/** The layouts a slide's frontmatter may name. */
export const LAYOUTS = [
  {
    name: "content",
    summary: "The default. The first heading sits at the top and the rest of the slide flows below it.",
  },
  {
    name: "cover",
    summary: "The opening slide. A large title, centered, with the content below it as a subtitle.",
  },
  {
    name: "section",
    summary: "A divider between parts of the talk. One large heading, left-aligned in the lower third.",
  },
  {
    name: "center",
    summary: "One idea in the middle of the slide, such as a quote, a number or a single image.",
  },
  {
    name: "blank",
    summary: "An edge-to-edge canvas with no padding, for a full-bleed image, video or custom composition.",
  },
] as const;

/** A layout's name. */
export type LayoutName = (typeof LAYOUTS)[number]["name"];

/** The layout a slide gets when its frontmatter names none. */
export const DEFAULT_LAYOUT = "content" satisfies LayoutName;

/** Every layout name, in the order `describe` lists them. */
export const LAYOUT_NAMES = LAYOUTS.map((layout) => layout.name);

/** The keys a slide's frontmatter may hold. Any other key fails `check`. */
export const FRONTMATTER_FIELDS = [
  { name: "layout", type: "string", summary: `One of the layouts. Default: ${DEFAULT_LAYOUT}.` },
  { name: "notes", type: "string", summary: "Speaker notes. They never render on the slide." },
] as const;

/** A component every slide can use without importing it. */
export type DeckComponent = {
  /** The JSX name. */
  readonly name: string;
  /** A one-line example. */
  readonly usage: string;
  /** What it does. */
  readonly summary: string;
};

/** The components every slide can use without importing them. */
export const COMPONENTS: readonly DeckComponent[] = [
  {
    name: "Step",
    usage: "<Step>Shown on the next key press</Step>",
    summary:
      "Content revealed one key press at a time, in document order. The deck counts the steps when it compiles the slide, so deep links and keyboard navigation agree on the last one. An unrevealed step keeps its space, is hidden and is inert.",
  },
  {
    name: "Morph",
    usage: '<Morph name="logo"><img src={logo} alt="Fuse" /></Morph>',
    summary:
      "Wraps exactly one HTML element, such as <img> or <span>. When the next slide has a Morph with the same name, the element travels from its old place to its new one during the slide change. A Morph without a partner fades with the slide. Names use lowercase letters, digits and dashes, once per slide. Import an image before using it (import logo from '../logo.svg'), so the build bundles it.",
  },
  {
    name: "Video",
    usage: '<Video src={demo} title="Demo" />',
    summary:
      "Renders a quiet Fuse play button on the slide (showing `title` inside the button when given), and lazily loads and expands the video edge-to-edge on the canvas when pressed. Press Escape or wait for the video to end to return to the slide. Import the video before using it (import demo from '../assets/demo.mp4'), so the build bundles it. Accepts optional title, poster, captions, loop and muted props.",
  },
  {
    name: "Split",
    usage: '<Split ratio="2:3"><div>…</div><div>…</div></Split>',
    summary:
      "Places two blocks side by side across the remaining height of the slide, for pairing text or metrics with a Fuse chart, image or <Video>. Optional ratio is 1:1, 2:3, 3:2, 1:2 or 2:1, defaulting to 1:1. Optional align is stretch, center or start, defaulting to stretch.",
  },
  {
    name: "ElmeraCover",
    usage: '<ElmeraCover background="ghost-fiber" />',
    summary:
      "Centers Fuse's ElmeraGroupLogo wordmark with the tagline 'Preferred by more customers. Every day.' in Inter using the active theme's neutral tokens. Pass tagline to replace the line, pass tagline={null} or \"\" to omit it, or compose <ElmeraCover.Tagline render={<a href=\"…\" />}>…</ElmeraCover.Tagline> to render the tagline as any element via Base UI's render prop. Optional background is 'none' or 'ghost-fiber', defaulting to 'none', for a monochrome fiber canvas behind the cover.",
  },
  {
    name: "Bento",
    usage: "<Bento columns={4} rows={3}><SpotlightCard>…</SpotlightCard></Bento>",
    summary:
      "Arranges <SpotlightCard> tiles in a neutral slide-scale bento grid with coordinated radial spotlights and border proximity glow across neighboring tiles. Optional columns is 2, 3 or 4, defaulting to 4. Optional rows is 2 or 3, optional gap sets spacing in canvas pixels, optional spotlight toggles the lighting effect, and optional cursor takes local x, y coordinates to drive spotlights programmatically.",
  },
  {
    name: "SpotlightCard",
    usage: '<SpotlightCard colSpan={2} title="Button">…</SpotlightCard>',
    summary:
      "Renders a neutral Fuse-token card surface with a soft radial spotlight and luminous border proximity ring. Works standalone or inside <Bento>. Accepts optional colSpan, rowSpan, title, description, active and spotlight props.",
  },
  {
    name: "Metrics",
    usage: '<Metrics columns={4} dividers><Metric value="94" label="Components" /></Metrics>',
    summary:
      "Arranges <Metric> items in a horizontal band, equal-column grid or vertical stack. Optional columns is 2, 3 or 4 in row layout, optional direction is row or column (defaulting to row), optional dividers draws 1px structural hairlines, and optional size and align set defaults inherited by child <Metric> items.",
  },
  {
    name: "Metric",
    usage: '<Metric value="94" label="Components" detail="Forms, tables, dialogs and charts" />',
    summary:
      "Displays one headline figure with tabular numerals and optical display tracking, paired with an optional label and muted detail line. Works inside <Metrics>, <SpotlightCard>, <Split> or standalone. Optional size is compact, default or hero; optional align is start or center.",
  },
  {
    name: "Typewriter",
    usage: "<Step><Typewriter>Typed when this step is revealed</Typewriter></Step>",
    summary:
      'Types its text one character at a time when a forward key press reveals its <Step>, or opens the slide for one outside any <Step>, so a long passage can be paced one key press at a time. A key press while it types finishes it; reaching the slide from a later one, or a step through the address, shows the text whole. Text and plain HTML type a character at a time; a component, such as a Fuse Badge, an empty element such as <img />, or an element whose content is not plain text, such as <svg> or <textarea>, appears whole when the typing reaches it. A plain HTML element carries data-typewriter="untyped" until the typing reaches it and "typing" while its text types, so a slide can style a highlight to land when its word is complete. The untyped rest keeps its place, hidden from focus and screen readers, so nothing reflows. Optional speed is characters per second, defaulting to 60; a speed that is not a positive number, or reduced motion, shows the text whole, and turning either on while it types finishes it.',
  },
];

/**
 * What a `<Morph>` name may be. It becomes part of a CSS `view-transition-name`, so it must be an
 * identifier: lowercase letters, digits and dashes, starting with a letter.
 */
export const MORPH_NAME = /^[a-z][a-z0-9-]*$/;

/** The settings `deck.json` holds besides the slide order. */
export const DECK_FIELDS = [
  { name: "title", type: "string", summary: "The deck's title, shown in the browser tab." },
  {
    name: "theme",
    type: "string",
    summary:
      "A Fuse theme slug, <identity>-<brand>-<segment>, such as neutral-elma-private. `check` validates it against Fuse.",
  },
  { name: "density", type: "string", summary: "dense or comfortable, Fuse's document density." },
  { name: "aspect", type: "string", summary: "The slide canvas, 16:9 (1920×1080) or 4:3 (1440×1080)." },
  {
    name: "locale",
    type: "string",
    summary: "Optional Fuse locale, en-US, nb-NO, sv-SE or fi-FI. Defaults to en-US.",
  },
  {
    name: "order",
    type: "string[]",
    summary: "The slide ids in presentation order. Edit it through `fuse-deck slides`, never by hand.",
  },
] as const;

/** What each command does, for agents deciding which to run. */
export const VERBS = [
  { usage: "fuse-deck create <dir> [--brief <text>] [--theme <slug>]", summary: "Scaffold a new deck." },
  { usage: "fuse-deck describe", summary: "Print this vocabulary." },
  { usage: "fuse-deck slides list", summary: "List the slides in order, with each one's title and layout." },
  {
    usage: "fuse-deck slides add <id> [--after <id>] [--layout <name>] [--title <text>]",
    summary: "Create slides/<id>.mdx and add it to the order, at the end or after another slide.",
  },
  {
    usage: "fuse-deck slides move <id> (--after <id> | --before <id>)",
    summary: "Move a slide in the order.",
  },
  { usage: "fuse-deck slides remove <id>", summary: "Take a slide out of the order and delete its file." },
  {
    usage: "fuse-deck dev [--port <n>]",
    summary:
      "Serve the deck with live reload. With --json it prints one { url } document once the server listens.",
  },
  {
    usage: "fuse-deck build [--out <dir>]",
    summary:
      "Build the deck into static files, dist/ by default. The build empties --out first, so it refuses a directory that holds the deck or sits in slides/, and an existing one that is not empty unless an earlier build wrote it.",
  },
  {
    usage: "fuse-deck check",
    summary:
      "Report dangling ids, orphan files, invalid frontmatter, slides that do not compile and an invalid theme.",
  },
  {
    usage: "fuse-deck mcp",
    summary:
      "Serve describe, slides list, add, move and remove, and check as MCP tools over stdio, for the deck in the working directory, until stdin ends. Each tool returns the document its command prints with --json.",
  },
] as const;

/** How a deck lays out its files. Agents edit the slide files directly. */
export const FILES = [
  { path: "deck.json", summary: "Settings and slide order. Change the order through `fuse-deck slides`." },
  {
    path: "slides/<id>.mdx",
    summary:
      "One slide: optional frontmatter, then MDX. The first heading is the slide's title. Import local components and assets with relative paths. Style with Fuse and plain .css files: Sass, Less, Stylus and CSS Modules do not load.",
  },
  { path: "BRIEF.md", summary: "The brief the deck was created from, verbatim." },
  { path: "AGENTS.md", summary: "Where an agent starts." },
  {
    path: "public/",
    summary:
      "Files served and built as they are, by their path from the deck's root. Every file in a deck is a regular file or a directory: a deck holds no symbolic links, and one that does fails to open with DeckEntryRefused.",
  },
] as const;
