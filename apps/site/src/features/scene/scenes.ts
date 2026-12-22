import { CHAT_STEPS } from "../assistant/steps";
import { DOORS_STEPS } from "../auth/steps";
import { FORM_STEPS } from "../drafts/steps";
import { DESK_STEPS } from "../opening/steps";
import { RUN_STEPS } from "../queue/steps";
import { LIVE_STEPS } from "../realtime/steps";

export const SCENES = {
  desk: DESK_STEPS,
  run: RUN_STEPS,
  live: LIVE_STEPS,
  doors: DOORS_STEPS,
  form: FORM_STEPS,
  chat: CHAT_STEPS,
};

export type SceneId = keyof typeof SCENES;
