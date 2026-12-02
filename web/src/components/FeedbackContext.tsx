import { createContext, useContext } from 'react';

/** Where a report starts from: an error's code (and reason) goes in as the first line, with the technical data ticked. */
export interface ProblemSource { code: string; reason?: string }
export interface FeedbackApi { open(from?: ProblemSource): void }

/**
 * Lets every ErrorBanner open the feedback window (0.18.0, also during the welcome steps). Layout owns the window and
 * provides this; null outside Layout and in the demo (there is nothing real to report there), so no button shows.
 */
export const FeedbackContext = createContext<FeedbackApi | null>(null);

export function useFeedback(): FeedbackApi | null {
  return useContext(FeedbackContext);
}
