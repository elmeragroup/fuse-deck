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
 * the reveal cue `cue`, and `typed` counts the units shown so far.
 */
type Progress =
  | { readonly _tag: "Whole" }
  | { readonly _tag: "Typing"; readonly cue: number; readonly typed: number };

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
 * elements type a character at a time; a component, such as a Fuse `Badge`, or an empty element
 * such as `<img>`, appears whole when the typing reaches it. The untyped rest keeps its place,
 * hidden, so the layout never moves and focus and assistive technology skip it; the text is busy
 * until it is typed. An unusable speed and reduced motion show the text whole.
 */
export function Typewriter({ speed = DEFAULT_SPEED, className, children }: TypewriterProps) {
  const visible = useStepVisible();
  const ordinal = useStepOrdinal();
  const cue = use(RevealCues);
  const reducedMotion = useSyncExternalStore(subscribeToReducedMotion, prefersReducedMotion, () => false);
  // MDX passes an attribute written as speed="40" as a string, so read it as a number here.
  const parsed = Number(speed);
  const perSecond = Number.isFinite(parsed) && parsed > 0 && !reducedMotion ? parsed : null;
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
    // never type at once.
    if (!visible || id !== previous) {
      setProgress(startedBy(cue, ordinal, visible, perSecond));
    }
  }, [cue, ordinal, visible, perSecond]);

  const run = progress._tag === "Typing" ? progress.cue : null;
  useEffect(() => {
    if (run === null || perSecond === null) {
      return undefined;
    }
    let frame = 0;
    let start: number | null = null;
    const tick = (now: number) => {
      start ??= now;
      const typed = Math.floor(((now - start) * perSecond) / 1000);
      // A frame already queued when a key press finished the text, or a newer reveal restarted it,
      // belongs to an old pass, so it leaves the progress alone. The last unit ends the pass.
      setProgress((previous) => {
        if (previous._tag !== "Typing" || previous.cue !== run) {
          return previous;
        }
        if (typed >= total) {
          return WHOLE;
        }
        return previous.typed === typed ? previous : { _tag: "Typing", cue: run, typed };
      });
      if (typed < total) {
        frame = requestAnimationFrame(tick);
      }
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [run, total, perSecond]);

  const shown = progress._tag === "Typing" && perSecond !== null ? progress.typed : total;
  const typing = shown < total;
  const root = useRef<HTMLSpanElement | null>(null);
  const caret = useRef<HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    if (root.current !== null && caret.current !== null) {
      placeCaret(root.current, caret.current);
    }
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

/** The progress a cue starts: a pass of typing when it cues this text's step, or the whole text. */
function startedBy(
  cue: RevealCue | null,
  ordinal: number,
  visible: boolean,
  perSecond: number | null
): Progress {
  return cue?.step === ordinal && visible && perSecond !== null
    ? { _tag: "Typing", cue: cue.id, typed: 0 }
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
 * Moves the caret onto the cut: the first untyped piece. The caret is out of flow and after the
 * text, so it never splits a run of text, which would change its shaping and so its wrapping. The
 * deck scales its canvas, so an offset measured on screen is divided by that scale.
 */
function placeCaret(root: HTMLElement, caret: HTMLElement): void {
  const cut = root.querySelector(".deck-typewriter-pending, [data-typewriter='untyped']");
  if (cut === null) {
    return;
  }
  // A Range measures any cut: a pending run of text, an empty element, or a component's wrapper,
  // which has no box of its own.
  const range = document.createRange();
  range.selectNode(cut);
  const target = range.getClientRects()[0];
  if (target === undefined) {
    return;
  }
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
  const x = (target.left - from.left) / scale;
  const y = (middle - from.height / 2 - from.top) / scale;
  caret.style.translate = `${String(x)}px ${String(y)}px`;
}

/**
 * The typing state Typewriter writes on a host element it has not finished: `untyped` before the
 * first character, `typing` while the cut is inside it. A finished element carries no state.
 */
type TypingState = "untyped" | "typing";

/** An element's props as Typewriter reads and writes them. */
type ElementProps = { readonly children?: ReactNode; readonly "data-typewriter"?: TypingState };

/**
 * A slide's children, parsed once into what typing needs: text split into graphemes, elements
 * Typewriter walks into, empty host elements and atoms that appear whole.
 */
type Piece =
  | { readonly _tag: "Text"; readonly graphemes: readonly string[] }
  | { readonly _tag: "Atom"; readonly node: ReactNode }
  | { readonly _tag: "Empty"; readonly element: ReactElement<ElementProps> }
  | {
      readonly _tag: "Element";
      /** A host element takes the `data-typewriter` state; a fragment has no attributes. */
      readonly kind: "host" | "fragment";
      readonly element: ReactElement<ElementProps>;
      readonly pieces: readonly Piece[];
      readonly units: number;
    };

/** Text as MDX passes it through: a string or a number. */
function isText(node: ReactNode): node is string | number {
  // oxlint-disable-next-line anti-slop/no-runtime-typeof -- MDX passes text through untyped, as a string or a number
  return typeof node === "string" || typeof node === "number";
}

/**
 * Adjacent text children join into one run before they are split, so a character written across
 * two of them, such as a letter and its accent, types as one.
 */
function parsePieces(node: ReactNode): readonly Piece[] {
  const runs = Children.toArray(node).reduce<readonly ReactNode[]>((all, child) => {
    const last = all.at(-1);
    return isText(child) && isText(last)
      ? [...all.slice(0, -1), `${String(last)}${String(child)}`]
      : [...all, child];
  }, []);
  return runs.map(parsePiece).filter((piece) => piece._tag !== "Text" || piece.graphemes.length > 0);
}

/**
 * A host element or a fragment with content is walked, so its text types a character at a time.
 * An empty host element, such as `<br />`, is one unit that carries the typing state. A component
 * or anything else is one atom.
 */
function parsePiece(node: ReactNode): Piece {
  if (isValidElement<ElementProps>(node)) {
    // oxlint-disable-next-line anti-slop/no-runtime-typeof -- React types an HTML element by its tag name; a component's or a Fragment's type is not a string
    const kind = typeof node.type === "string" ? "host" : node.type === Fragment ? "fragment" : null;
    const pieces = kind === null ? [] : parsePieces(node.props.children);
    if (kind === "host" && pieces.length === 0) {
      return { _tag: "Empty", element: node };
    }
    return kind === null || pieces.length === 0
      ? { _tag: "Atom", node }
      : { _tag: "Element", kind, element: node, pieces, units: unitsIn(pieces) };
  }
  return isText(node) ? { _tag: "Text", graphemes: graphemesOf(String(node)) } : { _tag: "Atom", node };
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

/** How many typing units the pieces hold: one per grapheme, one per empty element, and one per atom. */
function unitsIn(pieces: readonly Piece[]): number {
  return pieces.reduce((sum, piece) => sum + unitsOf(piece), 0);
}

function unitsOf(piece: Piece): number {
  switch (piece._tag) {
    case "Text":
      return piece.graphemes.length;
    case "Atom":
    case "Empty":
      return 1;
    case "Element":
      return piece.units;
  }
}

/**
 * The pieces with their first `budget` units shown and the rest hidden in place. Every state
 * renders the same tree, so React never remounts a component as the typing reaches it. The walk is
 * one pass in document order, so its mutable count stays inside this call.
 */
function typedPrefix(pieces: readonly Piece[], budget: number): ReactNode {
  let left = budget;

  // An element is always walked into, never hidden whole, so the cut lands inside its text.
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
            <span className="deck-typewriter-pending">{rest}</span>
          </>
        );
      }
      case "Atom": {
        // An atom keeps one wrapper whether the cut has reached it or not, so React never remounts it.
        const reached = left > 0;
        left -= reached ? 1 : 0;
        return (
          <span className={reached ? "deck-typewriter-atom" : "deck-typewriter-atom deck-typewriter-pending"}>
            {piece.node}
          </span>
        );
      }
      case "Empty": {
        // No children argument, so a void element such as <img> keeps none.
        const reached = left > 0;
        left -= reached ? 1 : 0;
        return reached ? piece.element : cloneElement(piece.element, { "data-typewriter": "untyped" });
      }
      case "Element": {
        const reached = left;
        const children = renderAll(piece.pieces);
        const state: TypingState | null =
          piece.kind !== "host" ? null : reached === 0 ? "untyped" : reached < piece.units ? "typing" : null;
        return cloneElement(
          piece.element,
          state === null ? undefined : { "data-typewriter": state },
          children
        );
      }
    }
  };

  const renderAll = (all: readonly Piece[]): ReactNode =>
    all.map((piece, index) => <Fragment key={index}>{render(piece)}</Fragment>);

  return renderAll(pieces);
}
