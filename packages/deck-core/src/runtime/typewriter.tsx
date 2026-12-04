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
} from "react";
import type { ReactElement, ReactNode } from "react";

import { RevealedSteps, useStepVisible } from "./step.tsx";

/** The props a slide gives `<Typewriter>`. */
export type TypewriterProps = {
  /** Characters typed per second. Defaults to 60. A value that is not a positive number shows the text whole. */
  readonly speed?: number;
  readonly className?: string;
  readonly children?: ReactNode;
};

const DEFAULT_SPEED = 60;

/**
 * How much of the text shows. `Whole` shows all of it. `Typing` is one pass of typing: `run`
 * counts the passes, so a new reveal restarts the clock, and `typed` counts the units shown so far.
 */
type Progress =
  | { readonly _tag: "Whole" }
  | { readonly _tag: "Typing"; readonly run: number; readonly typed: number };

/**
 * Types its text one character at a time when it is revealed, so a slide can pace a long passage
 * one `<Step>` at a time.
 *
 * It types when its `<Step>` is revealed, or when the slide opens at its first step for one outside
 * any `<Step>`. A slide reached from a later one, or through a deep link past the step, shows the
 * text whole. Text and plain HTML elements type a character at a time; a component, such as a
 * Fuse `Badge`, appears whole when the typing reaches it. The untyped rest keeps its place, so the
 * layout never moves. Screen readers read the whole text, and reduced motion shows it whole.
 */
export function Typewriter({ speed = DEFAULT_SPEED, className, children }: TypewriterProps) {
  const visible = useStepVisible();
  const revealed = use(RevealedSteps);
  const pieces = useMemo(() => parsePieces(children), [children]);
  const total = unitsIn(pieces);
  const [progress, setProgress] = useState<Progress>(() =>
    visible && revealed === 0 ? { _tag: "Typing", run: 1, typed: 0 } : { _tag: "Whole" }
  );
  // What this instance last committed. Refs, read in a layout effect, see only committed renders,
  // so a render React replays for a lower-priority update cannot start a pass twice. The effect
  // runs before paint, so the full text never shows in the frame a step is revealed.
  const committed = useRef({ visible, revealed });
  useLayoutEffect(() => {
    const previous = committed.current;
    committed.current = { visible, revealed };
    if (visible && !previous.visible) {
      setProgress((current) => ({
        _tag: "Typing",
        run: (current._tag === "Typing" ? current.run : 0) + 1,
        typed: 0,
      }));
    } else if (visible && revealed > previous.revealed) {
      // A key press that reveals a later step while this text still types finishes it, so a
      // presenter who moves on early never has two passages typing at once.
      setProgress({ _tag: "Whole" });
    }
  }, [visible, revealed]);

  const run = progress._tag === "Typing" ? progress.run : 0;
  useEffect(() => {
    if (run === 0 || !visible) {
      return undefined;
    }
    // MDX passes an attribute written as speed="40" as a string, so read it as a number here.
    const parsed = Number(speed);
    const perSecond = Number.isFinite(parsed) && parsed > 0 ? parsed : null;
    let frame = 0;
    let start: number | null = null;
    const tick = (now: number) => {
      start ??= now;
      const typed =
        perSecond === null ? total : Math.min(total, Math.floor(((now - start) * perSecond) / 1000));
      // A frame already queued when a key press finished the text, or a newer reveal restarted it,
      // belongs to an old pass, so it leaves the progress alone.
      setProgress((previous) =>
        previous._tag !== "Typing" || previous.run !== run || previous.typed === typed
          ? previous
          : { _tag: "Typing", run, typed }
      );
      if (typed < total) {
        frame = requestAnimationFrame(tick);
      }
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [run, visible, total, speed]);

  const shown = progress._tag === "Whole" ? total : Math.min(progress.typed, total);
  const typing = shown < total;
  return (
    <span
      className={className === undefined ? "deck-typewriter" : `deck-typewriter ${className}`}
      data-typing={typing ? "" : undefined}>
      <span aria-hidden="true">{typedPrefix(pieces, shown)}</span>
      <span className="deck-typewriter-text">{children}</span>
    </span>
  );
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * The typing state Typewriter writes on a host element it has not finished: `untyped` before the
 * first character, `typing` while the cut is inside it. A finished element carries no state.
 */
type TypingState = "untyped" | "typing";

/** An element's props as Typewriter reads and writes them. */
type ElementProps = { readonly children?: ReactNode; readonly "data-typewriter"?: TypingState };

/**
 * A slide's children, parsed once into what typing needs: text split into graphemes, elements
 * Typewriter walks into, and atoms that appear whole.
 */
type Piece =
  | { readonly _tag: "Text"; readonly graphemes: readonly string[] }
  | { readonly _tag: "Atom"; readonly node: ReactNode }
  | {
      readonly _tag: "Element";
      /** A host element takes the `data-typewriter` state; a fragment has no attributes. */
      readonly kind: "host" | "fragment";
      readonly element: ReactElement<ElementProps>;
      readonly pieces: readonly Piece[];
      readonly units: number;
    };

function parsePieces(node: ReactNode): readonly Piece[] {
  return Children.toArray(node).map(parsePiece);
}

/**
 * A host element or a fragment with content is walked, so its text types a character at a time.
 * A component, an empty element such as `<br />`, or anything else is one atom.
 */
function parsePiece(node: ReactNode): Piece {
  if (isValidElement<ElementProps>(node)) {
    // oxlint-disable-next-line anti-slop/no-runtime-typeof -- React types an HTML element by its tag name; a component's or a Fragment's type is not a string
    const kind = typeof node.type === "string" ? "host" : node.type === Fragment ? "fragment" : null;
    const pieces = kind === null ? [] : parsePieces(node.props.children);
    return kind === null || pieces.length === 0
      ? { _tag: "Atom", node }
      : { _tag: "Element", kind, element: node, pieces, units: unitsIn(pieces) };
  }
  // oxlint-disable-next-line anti-slop/no-runtime-typeof -- MDX passes text through untyped, as a string or a number
  if (typeof node === "string" || typeof node === "number") {
    return { _tag: "Text", graphemes: Array.from(graphemes.segment(String(node)), ({ segment }) => segment) };
  }
  return { _tag: "Atom", node };
}

/** How many typing units the pieces hold: one per grapheme, and one per atom. */
function unitsIn(pieces: readonly Piece[]): number {
  return pieces.reduce((sum, piece) => sum + unitsOf(piece), 0);
}

function unitsOf(piece: Piece): number {
  switch (piece._tag) {
    case "Text":
      return piece.graphemes.length;
    case "Atom":
      return 1;
    case "Element":
      return piece.units;
  }
}

/**
 * The pieces with their first `budget` units shown and the rest hidden in place, with a caret at
 * the cut. The walk is one pass in document order, so its mutable state stays inside this call.
 */
function typedPrefix(pieces: readonly Piece[], budget: number): ReactNode {
  const walker = { left: budget, caret: false };

  const pending = (content: ReactNode): ReactNode => {
    const caret = walker.caret ? null : <span className="deck-typewriter-caret" />;
    walker.caret = true;
    return (
      <>
        {caret}
        <span className="deck-typewriter-pending">{content}</span>
      </>
    );
  };

  // An element is always walked into, never hidden whole, so the caret lands inside its text: a
  // caret placed before a block such as <p> would sit on a line of its own.
  const render = (piece: Piece): ReactNode => {
    switch (piece._tag) {
      case "Text": {
        if (walker.left === 0) {
          return pending(piece.graphemes.join(""));
        }
        const shown = piece.graphemes.slice(0, walker.left).join("");
        const rest = piece.graphemes.slice(walker.left).join("");
        walker.left = Math.max(0, walker.left - piece.graphemes.length);
        return rest === "" ? (
          shown
        ) : (
          <>
            {shown}
            {pending(rest)}
          </>
        );
      }
      case "Atom":
        if (walker.left === 0) {
          return pending(piece.node);
        }
        walker.left -= 1;
        return piece.node;
      case "Element": {
        const reached = walker.left;
        const children = renderAll(piece.pieces);
        const state: TypingState | null = reached === 0 ? "untyped" : reached < piece.units ? "typing" : null;
        return piece.kind === "host" && state !== null
          ? cloneElement(piece.element, { "data-typewriter": state }, children)
          : cloneElement(piece.element, undefined, children);
      }
    }
  };

  const renderAll = (all: readonly Piece[]): ReactNode =>
    all.map((piece, index) => <Fragment key={index}>{render(piece)}</Fragment>);

  return renderAll(pieces);
}
