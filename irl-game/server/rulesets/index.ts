import type { Ruleset } from '../types.ts';
import { skeletonCrew } from './skeleton-crew.ts';

/** Every ruleset this server can host. An escape room goes here next. */
export const rulesets: Record<string, Ruleset<any, any>> = {
  [skeletonCrew.name]: skeletonCrew,
};
