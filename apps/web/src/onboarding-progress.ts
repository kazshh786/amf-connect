import type { Role } from '@amf/contracts';
import type { TutorialGuide } from './onboarding-content';

export interface TutorialResume {
  guideId: string;
  stepId: string;
}

export interface TutorialProgress {
  version: number;
  welcomeDismissed: boolean;
  completed: string[];
  resume: TutorialResume | null;
}

export function tutorialStorageKey(accountId: string, role: Role, version: number) {
  return `amf:tutorial:v${version}:${encodeURIComponent(accountId)}:${role}`;
}

export function emptyTutorialProgress(version: number): TutorialProgress {
  return { version, welcomeDismissed: false, completed: [], resume: null };
}

/** Restore only known guide/step identifiers. This store contains no operational records. */
export function parseTutorialProgress(
  raw: string | null,
  guides: readonly TutorialGuide[],
  version: number,
): TutorialProgress {
  const empty = emptyTutorialProgress(version);
  if (!raw || raw.length > 64_000) return empty;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return empty;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return empty;
  const stored = value as Record<string, unknown>;
  if (stored.version !== version) return empty;
  const storedCompleted = Array.isArray(stored.completed) ? stored.completed : [];
  const completed = Array.isArray(stored.completed)
    ? guides.filter((guide) => storedCompleted.includes(guide.id)).map((guide) => guide.id)
    : [];
  let resume: TutorialResume | null = null;
  if (stored.resume && typeof stored.resume === 'object' && !Array.isArray(stored.resume)) {
    const position = stored.resume as Record<string, unknown>;
    const guide = guides.find((entry) => entry.id === position.guideId);
    const step = guide?.steps.find((entry) => entry.id === position.stepId);
    if (guide && step) resume = { guideId: guide.id, stepId: step.id };
  }
  return {
    version,
    welcomeDismissed: stored.welcomeDismissed === true,
    completed,
    resume,
  };
}

/** Serialize a validated, minimal payload even if a caller supplies additional properties. */
export function serializeTutorialProgress(
  progress: TutorialProgress,
  guides: readonly TutorialGuide[],
  version: number,
) {
  return JSON.stringify(parseTutorialProgress(JSON.stringify(progress), guides, version));
}
