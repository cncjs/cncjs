import {
  MAX_FEEDRATE,
  MAX_STEPS,
  isKeyName,
  isKeypadAction,
  normalizeKeypadConfig,
} from '@cncjs-next/shared/keypad';
import config from '../services/configstore';
import { getKeypadService, listDevices } from '../services/keypad';
import { sendSaveFailed } from './errors';
import { route, sendInvalid, v } from './validation';
import type { Issue } from './validation';

const CONFIG_KEY = 'keypad';

const updateBody = v.object({
  enabled: v.optional(v.boolean()),
  device: v.optional(v.string({ maxLength: 256 })),
  port: v.optional(v.string({ maxLength: 256 })),
  mode: v.optional(v.oneOf(['step', 'continuous'] as const)),
  steps: v.optional(v.array(v.number({ min: 0.0001, max: 1000 }), { maxLength: MAX_STEPS })),
  feedrate: v.optional(v.number({ min: 1, max: MAX_FEEDRATE })),
  mapping: v.optional(v.record(v.string({ maxLength: 300 }))),
});

const snapshot = () => {
  const service = getKeypadService();
  return { config: service.getConfig(), status: service.getStatus() };
};

/** `GET /api/keypad`: the effective config (defaults filled in) and the live status. */
export const get = (req: unknown, res: { send(body: unknown): unknown }): void => {
  res.send(snapshot());
};

/** `GET /api/keypad/devices`: candidate evdev nodes (`/dev/input/by-id/*event*`) with their names. */
export const devices = async (req: unknown, res: { send(body: unknown): unknown }): Promise<void> => {
  res.send({ devices: await listDevices() });
};

/**
 * `PUT /api/keypad`: changes the given fields (a missing field is kept), validates the mapping, saves
 * `.cncrc` and applies it at once. The mapping, when sent, replaces the old one as a whole.
 */
export const update = route({ body: updateBody }, (req, res) => {
  const body = req.valid.body;
  const issues: Issue[] = [];
  if (body.mapping) {
    Object.keys(body.mapping).forEach((key) => {
      if (!isKeyName(key)) {
        issues.push({ path: `body.mapping.${key}`, message: 'is not a Linux key name (for example KEY_KP8)' });
      } else if (!isKeypadAction(body.mapping![key])) {
        issues.push({ path: `body.mapping.${key}`, message: 'is not a keypad action' });
      }
    });
  }
  if (body.steps && body.steps.length === 0) {
    issues.push({ path: 'body.steps', message: 'must have at least one step' });
  }
  if (issues.length > 0) {
    sendInvalid(res, issues);
    return;
  }

  const merged = normalizeKeypadConfig({ ...getKeypadService().getConfig(), ...body });
  try {
    config.set(CONFIG_KEY, merged);
  } catch {
    sendSaveFailed(res);
    return;
  }
  getKeypadService().reconfigure();
  res.send(snapshot());
});
