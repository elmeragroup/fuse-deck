import { createContext, use } from "react";
import type { ReactNode } from "react";

/** How many of the current slide's steps are revealed. */
export const RevealedSteps = createContext(0);

/**
 * What the move that committed the current position revealed, for an effect that plays on a reveal.
 * A move that reveals exactly the next thing going forward cues `step`, the step it revealed, under
 * a fresh `id`; step 0 is the slide's own content, cued when a forward move enters the slide and on
 * the deck's first load at step 0. A move backward or an address jump cues nothing.
 */
export type RevealCue = { readonly id: number; readonly step: number };

/** The current position's reveal cue, or null. */
export const RevealCues = createContext<RevealCue | null>(null);

/** Whether every enclosing `<Step>` ancestor is currently revealed. */
const StepVisible = createContext(true);

/** The ordinal of the innermost enclosing `<Step>`, or 0 outside any. */
const StepOrdinal = createContext(0);

/** Returns the ordinal of the innermost enclosing `<Step>`, or 0 when rendered outside any `<Step>`. */
export function useStepOrdinal(): number {
  return use(StepOrdinal);
}

/**
 * Returns whether every enclosing `<Step>` ancestor is revealed, or `true` when rendered outside
 * any `<Step>`.
 */
export function useStepVisible(): boolean {
  return use(StepVisible);
}

/** The props the compile pass gives a `<Step>`. */
export type StepProps = {
  /**
   * The step's ordinal in its slide, from 1, as the compile pass writes it. The pass fails a slide
   * with a `<Step>` it cannot number, so every step that renders has one.
   */
  readonly index: string;
  /** Set by the compile pass for a step inside a paragraph. */
  readonly inline?: boolean;
  readonly children?: ReactNode;
};

/**
 * Content revealed one key press at a time. An unrevealed step keeps its space, is hidden, and is
 * inert, so it takes no focus and assistive technology skips it.
 */
export function Step({ index, inline, children }: StepProps) {
  const parentVisible = use(StepVisible);
  const revealed = use(RevealedSteps) >= Number(index);
  const visible = parentVisible && revealed;
  const Element = inline === true ? "span" : "div";
  return (
    <Element className="deck-step" data-revealed={revealed ? "" : undefined} inert={!revealed}>
      <StepVisible value={visible}>
        <StepOrdinal value={Number(index)}>{children}</StepOrdinal>
      </StepVisible>
    </Element>
  );
}
