import type { ComponentType } from 'react';
import { AiHelperStep } from './steps/AiHelperStep';
import { CvStep } from './steps/CvStep';
import { DoneStep } from './steps/DoneStep';
import { EmailStep } from './steps/EmailStep';
import { ProfileStep } from './steps/ProfileStep';
import { ReadStep } from './steps/ReadStep';
import { StoryStep } from './steps/StoryStep';
import { WelcomeStep } from './steps/WelcomeStep';
import type { OnboardingFlow } from '../types';

export interface StepProps { stepId: string; onNext: () => void }

export interface OnboardingStep {
  id: string;
  titleKey: string;
  status: 'available' | 'coming-soon';
  Component: ComponentType<StepProps>;
}

// The full welcome steps (until 0.15.0, and for people without a CV) — the same ids as ONBOARDING_STEP_ORDER on the server.
export const CLASSIC_STEPS: OnboardingStep[] = [
  { id: 'welcome', titleKey: 'onboarding.welcome.title', status: 'available', Component: WelcomeStep },
  { id: 'claude', titleKey: 'onboarding.ai.title', status: 'available', Component: AiHelperStep },
  { id: 'profile', titleKey: 'onboarding.profile.title', status: 'available', Component: ProfileStep },
  { id: 'email', titleKey: 'onboarding.email.title', status: 'available', Component: EmailStep },
  { id: 'done', titleKey: 'onboarding.done.title', status: 'available', Component: DoneStep },
];

// The short welcome steps (0.16.0) — the same ids as SIMPLE_STEP_ORDER on the server.
export const SIMPLE_STEPS: OnboardingStep[] = [
  { id: 'welcome', titleKey: 'onboarding.welcome.title', status: 'available', Component: WelcomeStep },
  { id: 'claude', titleKey: 'onboarding.ai.title', status: 'available', Component: AiHelperStep },
  { id: 'cv', titleKey: 'onboarding.cv.title', status: 'available', Component: CvStep },
  { id: 'read', titleKey: 'onboarding.read.title', status: 'available', Component: ReadStep },
  { id: 'story', titleKey: 'onboarding.story.title', status: 'available', Component: StoryStep },
  { id: 'done', titleKey: 'onboarding.done.title', status: 'available', Component: DoneStep },
];

export const stepsFor = (flow: OnboardingFlow): OnboardingStep[] => (flow === 'simple' ? SIMPLE_STEPS : CLASSIC_STEPS);
