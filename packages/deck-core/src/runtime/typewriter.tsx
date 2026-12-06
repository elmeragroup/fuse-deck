import {
  Children,
  cloneElement,
  Fragment,
  isValidElement,
  use,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ReactElement, ReactNode } from "react";

import { RevealCues, useStepOrdinal, useStepVisible } from "./step.tsx";
import type { RevealCue } from "./step.tsx";

/** The props a slide gives `<Typewriter>`. */
export type TypewriterProps = {
  /** Characters typed per second. Defaults to 60. A value that is not a positive number shows the text whole. */
  readonly speed?: number;
  readonly className?: string;
  readonly children?: ReactNode;
};

const DEFAULT_SPEED = 60;

/**
 * How much of the text shows. `Whole` shows all of it. `Typing` is one pass of typing, started by
 * the reveal cue `cue` at `perSecond` characters a second, and `typed` counts the units shown so far.
 */
type Progress =
  | { readonly _tag: "Whole" }
  | {
      readonly _tag: "Typing";
      readonly cue: number;
      readonly perSecond: number;
      readonly typed: number;
    };

/** One value, so setting the text whole when it already is leaves React nothing to render. */
const WHOLE: Progress = { _tag: "Whole" };

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

/**
 * Types its text one character at a time when it is revealed, so a slide can pace a long passage
 * one `<Step>` at a time.
 *
 * It types when a forward move reveals its `<Step>`, or, for one outside any `<Step>`, when a
 * forward move or the deck's first load opens the slide at its first step. A slide reached
 * backward, or a step reached through the address, shows the text whole. Text and plain HTML
 * elements type a character at a time; a component, such as a Fuse `Badge`, an empty element such
 * as `<img>`, or an element whose content is not flowed text, such as `<svg>` or `<textarea>`,
 * appears whole when the typing reaches it. The untyped rest keeps its place, hidden and inert, so
 * the layout never moves and focus and assistive technology skip it; the text is busy until it is
 * typed. An unusable speed and reduced motion show the text whole, and turning either on while it
 * types finishes the pass.
 */
export function Typewriter({ speed = DEFAULT_SPEED, className, children }: TypewriterProps) {
  const visible = useStepVisible();
  const ordinal = useStepOrdinal();
  const cue = use(RevealCues);
  const reducedMotion = useSyncExternalStore(subscribeToReducedMotion, prefersReducedMotion, () => false);
  const rate = rateOf(speed);
  const perSecond = reducedMotion ? null : rate;
  const pieces = useMemo(() => parsePieces(children), [children]);
  const total = unitsIn(pieces);

  const [progress, setProgress] = useState<Progress>(() => startedBy(cue, ordinal, visible, perSecond));
  // The cue this instance last saw committed. A ref, read in a layout effect, sees only committed
  // renders, so a render React replays for a lower-priority update cannot start a pass twice. The
  // effect runs before paint, so the full text never shows in the frame a step is revealed.
  const seen = useRef(cue?.id ?? null);
  useLayoutEffect(() => {
    const id = cue?.id ?? null;
    const previous = seen.current;
    seen.current = id;
    // A new cue for this text types it, and a hidden step shows it whole. Any other move, such as a
    // key press that reveals a later step while this text still types, finishes it, so two passages
    // never type at once. Typing that becomes unusable finishes the pass, so only a new cue types again.
    if (!visible || id !== previous || perSecond === null) {
      setProgress(startedBy(cue, ordinal, visible, perSecond));
    }
  }, [cue, ordinal, visible, perSecond]);

  // A pass keeps the rate and the start it began with, so a new speed applies from the next pass and
  // text that grows while it types keeps its typed prefix. The frames read the latest length.
  const run = progress._tag === "Typing" ? progress : null;
  const runCue = run?.cue ?? null;
  const runRate = run?.perSecond ?? null;
  const latestTotal = useRef(total);
  useLayoutEffect(() => {
    latestTotal.current = total;
  }, [total]);
  useEffect(() => {
    if (runCue === null || runRate === null) {
      return undefined;
    }
    let frame = 0;
    let start: number | null = null;
    const tick = (now: number) => {
      start ??= now;
      const typed = Math.floor(((now - start) * runRate) / 1000);
      const length = latestTotal.current;
      // A frame already queued when a key press finished the text, or a newer reveal restarted it,
      // belongs to an old pass, so it leaves the progress alone. The last unit ends the pass.
      setProgress((previous) => {
        if (previous._tag !== "Typing" || previous.cue !== runCue) {
          return previous;
        }
        if (typed >= length) {
          return WHOLE;
        }
        return previous.typed === typed ? previous : { ...previous, typed };
      });
      if (typed < length) {
        frame = requestAnimationFrame(tick);
      }
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [runCue, runRate]);

  const shown = progress._tag === "Typing" && perSecond !== null ? progress.typed : total;
  const typing = shown < total;
  const root = useRef<HTMLSpanElement | null>(null);
  const caret = useRef<HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    const rootElement = root.current;
    const caretElement = caret.current;
    if (rootElement === null || caretElement === null) {
      return undefined;
    }
    const place = () => {
      placeCaret(rootElement, caretElement);
    };
    place();
    // A web font that loads after the caret is placed moves the text under it.
    document.fonts.addEventListener("loadingdone", place);
    return () => {
      document.fonts.removeEventListener("loadingdone", place);
    };
  }, [shown, pieces]);

  return (
    <span
      ref={root}
      className={className === undefined ? "deck-typewriter" : `deck-typewriter ${className}`}
      data-typing={typing ? "" : undefined}
      aria-busy={typing ? true : undefined}>
      {typedPrefix(pieces, shown)}
      {typing ? <span ref={caret} className="deck-typewriter-caret" aria-hidden="true" /> : null}
    </span>
  );
}

/**
 * The characters a second a `speed` prop asks for, or null for a speed that cannot type. MDX passes
 * speed="40" as a string and a bare `speed` as `true`, so only a number or a numeric string counts.
 */
function rateOf(speed: AttributeValue): number | null {
  const parsed = isText(speed) ? Number(speed) : Number.NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/** The progress a cue starts: a pass of typing when it cues this text's step, or the whole text. */
function startedBy(
  cue: RevealCue | null,
  ordinal: number,
  visible: boolean,
  perSecond: number | null
): Progress {
  return cue?.step === ordinal && visible && perSecond !== null
    ? { _tag: "Typing", cue: cue.id, perSecond, typed: 0 }
    : WHOLE;
}

function subscribeToReducedMotion(onChange: () => void): () => void {
  const query = matchMedia(REDUCED_MOTION);
  query.addEventListener("change", onChange);
  return () => {
    query.removeEventListener("change", onChange);
  };
}

function prefersReducedMotion(): boolean {
  return matchMedia(REDUCED_MOTION).matches;
}

/**
 * Moves the caret onto the cut: the first untyped piece that has a box. The caret is out of flow
 * and after the text, so it never splits a run of text, which would change its shaping and so its
 * wrapping. The deck scales its canvas, so an offset measured on screen is divided by that scale.
 * With nothing left to measure, the caret hides.
 */
function placeCaret(root: HTMLElement, caret: HTMLElement): void {
  const found = cutOf(root);
  caret.hidden = found === null;
  if (found === null) {
    return;
  }
  const { cut, target, start } = found;
  const { color, fontSize } = getComputedStyle(cut.parentElement ?? root);
  caret.style.color = color;
  caret.style.fontSize = fontSize;
  caret.style.translate = "none";
  const from = caret.getBoundingClientRect();
  const canvas = root.closest(".deck-canvas");
  const scale =
    canvas instanceof HTMLElement && canvas.offsetWidth > 0
      ? canvas.getBoundingClientRect().width / canvas.offsetWidth
      : 1;
  // Centre the caret on the cut's line; a cut taller than two carets, such as a block, takes its top.
  const middle =
    target.height <= from.height * 2 ? target.top + target.height / 2 : target.top + from.height / 2;
  const x = (start - from.left) / scale;
  const y = (middle - from.height / 2 - from.top) / scale;
  caret.style.translate = `${String(x)}px ${String(y)}px`;
}

/** Where a cut starts: its first box, and the inline-start edge of that box on screen. */
type Cut = { readonly cut: Element; readonly target: DOMRect; readonly start: number };

/**
 * The first untyped piece of this typewriter that has a box, and where it starts. Untyped text is
 * measured at the logical start of its first character that has a box, which respects direction
 * and alignment and steps past a space collapsed at a soft wrap. An element is measured by its
 * first box, and a wrapper with no box of its own by its first descendant that has one, at its
 * inline-start edge. A piece with no box, such as a component that renders nothing, is skipped.
 */
function cutOf(root: HTMLElement): Cut | null {
  for (const cut of root.querySelectorAll("[data-typewriter-pending]")) {
    if (cut.parentElement?.closest(".deck-typewriter") !== root) {
      continue;
    }
    const text = cut.classList.contains("deck-typewriter-rest") ? cut.firstChild : null;
    const target = text instanceof Text ? textStart(text) : firstBox(cut);
    if (target !== null) {
      const start =
        text instanceof Text || getComputedStyle(cut).direction !== "rtl" ? target.left : target.right;
      return { cut, target, start };
    }
  }
  return null;
}

/** The collapsed box at the start of the first character of `text` that has one. */
function textStart(text: Text): DOMRect | null {
  const range = document.createRange();
  for (let offset = 0; offset < text.length; offset += 1) {
    range.setStart(text, offset);
    range.collapse(true);
    const box = range.getClientRects()[0];
    if (box !== undefined) {
      return box;
    }
  }
  return null;
}

/**
 * The first box of `node`: an element's own first box, or, for one with none, such as a
 * `display: contents` wrapper, the first box of its descendants in document order.
 */
function firstBox(node: Element): DOMRect | null {
  const own = node.getClientRects()[0];
  if (own !== undefined) {
    return own;
  }
  for (const child of node.childNodes) {
    const box = child instanceof Element ? firstBox(child) : child instanceof Text ? textStart(child) : null;
    if (box !== null) {
      return box;
    }
  }
  return null;
}

/**
 * The typing state Typewriter writes on a host element it has not finished: `untyped` before the
 * first character, `typing` while the cut is inside it. A finished element carries no state.
 */
type TypingState = "untyped" | "typing";

/** An element's props as Typewriter reads and writes them. */
type ElementProps = {
  readonly children?: ReactNode;
  readonly inert?: boolean;
  readonly "data-typewriter"?: TypingState;
  /** Marks each untyped piece the walk renders, in document order, for the caret to find. */
  readonly "data-typewriter-pending"?: "";
};

/**
 * A slide's children, parsed once into what typing needs: text split into graphemes, host elements
 * Typewriter walks into, host elements that appear whole, and atoms. `key` is the child's React
 * key, so a reordered child keeps its state; a run of text has none.
 */
type Piece = { readonly key: string | null } & (
  | { readonly _tag: "Text"; readonly graphemes: readonly string[] }
  | { readonly _tag: "Atom"; readonly node: ReactNode }
  | {
      readonly _tag: "Opaque";
      readonly element: ReactElement<ElementProps>;
      /** An SVG or MathML element, which takes `inert` from an HTML wrapper. */
      readonly foreign: boolean;
    }
  | {
      readonly _tag: "Element";
      readonly element: ReactElement<ElementProps>;
      readonly pieces: readonly Piece[];
      readonly units: number;
    }
);

/**
 * Host elements whose children are not flowed HTML text, so typing them would change what they
 * hold or how they measure. They appear whole, their children untouched.
 */
const OPAQUE = new Set([
  "svg",
  "math",
  "textarea",
  "select",
  "option",
  "title",
  "script",
  "style",
  "template",
]);

/** Opaque elements outside the HTML namespace, which ignore the HTML `inert` attribute. */
const FOREIGN = new Set(["svg", "math"]);

/** What MDX may pass as a child or an attribute, since it does not check a component's prop types. */
type AttributeValue = ReactNode | symbol;

/** Text as MDX passes it through: a string or a number. */
function isText(node: AttributeValue): node is string | number {
  // oxlint-disable-next-line anti-slop/no-runtime-typeof -- MDX passes text and attribute values through untyped
  return typeof node === "string" || typeof node === "number";
}

/** A child and its normalized React key. */
type Keyed = { readonly key: string | null; readonly node: ReactNode };

/**
 * The children with every fragment's children spliced in where it stands, since a fragment adds no
 * element. A spliced child's key is prefixed with its fragment's, so it stays unique.
 */
function flatten(node: ReactNode, prefix: string): readonly Keyed[] {
  return Children.toArray(node).flatMap((child): readonly Keyed[] => {
    if (!isValidElement<ElementProps>(child)) {
      return [{ key: null, node: child }];
    }
    const key = `${prefix}${child.key ?? ""}`;
    return child.type === Fragment ? flatten(child.props.children, `${key}/`) : [{ key, node: child }];
  });
}

/**
 * Adjacent text children join into one run before they are split, so a character written across
 * two of them, such as a letter and its accent, types as one.
 */
function parsePieces(node: ReactNode): readonly Piece[] {
  const runs = flatten(node, "").reduce<readonly Keyed[]>((all, child) => {
    const last = all.at(-1);
    return isText(child.node) && isText(last?.node)
      ? [...all.slice(0, -1), { key: null, node: `${String(last.node)}${String(child.node)}` }]
      : [...all, child];
  }, []);
  return runs.map(parsePiece).filter((piece) => piece._tag !== "Text" || piece.graphemes.length > 0);
}

/**
 * A host element with flowed content is walked, so its text types a character at a time. An empty
 * host element, such as `<br />`, or one in `OPAQUE` is one unit that carries the typing state. A
 * component or anything else is one atom.
 */
function parsePiece({ key, node }: Keyed): Piece {
  if (isText(node)) {
    return { key, _tag: "Text", graphemes: graphemesOf(String(node)) };
  }
  // oxlint-disable-next-line anti-slop/no-runtime-typeof -- React types an HTML element by its tag name; a component's type is not a string
  if (!isValidElement<ElementProps>(node) || typeof node.type !== "string") {
    return { key, _tag: "Atom", node };
  }
  const pieces = OPAQUE.has(node.type) ? [] : parsePieces(node.props.children);
  return pieces.length === 0
    ? { key, _tag: "Opaque", element: node, foreign: FOREIGN.has(node.type) }
    : { key, _tag: "Element", element: node, pieces, units: unitsIn(pieces) };
}

/** Splits text into graphemes, or into code points where the browser has no `Intl.Segmenter`. */
function graphemesOf(text: string): readonly string[] {
  // oxlint-disable-next-line anti-slop/no-runtime-typeof -- Intl.Segmenter is missing before Firefox 125, which the deck's browser target still covers
  if (typeof Intl.Segmenter !== "function") {
    return Array.from(text);
  }
  return Array.from(
    new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text),
    ({ segment }) => segment
  );
}

/** How many typing units the pieces hold: one per grapheme, one per opaque element, and one per atom. */
function unitsIn(pieces: readonly Piece[]): number {
  return pieces.reduce((sum, piece) => sum + unitsOf(piece), 0);
}

function unitsOf(piece: Piece): number {
  switch (piece._tag) {
    case "Text":
      return piece.graphemes.length;
    case "Atom":
    case "Opaque":
      return 1;
    case "Element":
      return piece.units;
  }
}

/**
 * The pieces with their first `budget` units shown and the rest hidden in place. Every state
 * renders the same tree, so React never remounts a component as the typing reaches it. An unreached
 * element is inert as well as hidden, so a descendant that makes itself visible still takes no
 * focus; an element's own `inert` survives once it is reached. The walk is one pass in document
 * order, so its mutable count stays inside this call.
 */
function typedPrefix(pieces: readonly Piece[], budget: number): ReactNode {
  let left = budget;

  // An element with flowed content is walked into, never hidden whole, so the cut lands inside its text.
  const render = (piece: Piece): ReactNode => {
    switch (piece._tag) {
      case "Text": {
        const cut = Math.min(left, piece.graphemes.length);
        left -= cut;
        const shown = piece.graphemes.slice(0, cut).join("");
        const rest = piece.graphemes.slice(cut).join("");
        return rest === "" ? (
          shown
        ) : (
          <>
            {shown}
            <span className="deck-typewriter-pending deck-typewriter-rest" data-typewriter-pending="">
              {rest}
            </span>
          </>
        );
      }
      case "Atom": {
        // An atom keeps one wrapper whether the cut has reached it or not, so React never remounts it.
        const reached = left > 0;
        left -= reached ? 1 : 0;
        return reached ? (
          <span className="deck-typewriter-atom">{piece.node}</span>
        ) : (
          <span className="deck-typewriter-atom deck-typewriter-pending" inert data-typewriter-pending="">
            {piece.node}
          </span>
        );
      }
      case "Opaque": {
        // No children argument, so the element keeps its own, and a void element such as <img> none.
        const reached = left > 0;
        left -= reached ? 1 : 0;
        if (!piece.foreign) {
          return reached
            ? piece.element
            : cloneElement(piece.element, {
                "data-typewriter": "untyped",
                "data-typewriter-pending": "",
                inert: true,
              });
        }
        // `inert` is an HTML attribute, so an SVG or MathML element takes it from a wrapper that every
        // state renders, so the element never remounts.
        return (
          <span className="deck-typewriter-atom" inert={!reached}>
            {reached
              ? piece.element
              : cloneElement(piece.element, { "data-typewriter": "untyped", "data-typewriter-pending": "" })}
          </span>
        );
      }
      case "Element": {
        const reached = left;
        const children = renderAll(piece.pieces);
        return cloneElement(
          piece.element,
          reached === 0
            ? { "data-typewriter": "untyped", inert: true }
            : reached < piece.units
              ? { "data-typewriter": "typing" }
              : undefined,
          children
        );
      }
    }
  };

  const renderAll = (all: readonly Piece[]): ReactNode =>
    all.map((piece, index) => <Fragment key={piece.key ?? index}>{render(piece)}</Fragment>);

  return renderAll(pieces);
}
