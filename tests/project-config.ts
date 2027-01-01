import assert from "node:assert/strict";
import { SettingsSchema } from "../server/settings.ts";

// A readConfig fake that refuses to answer unless it is asked with the settings of the project now on the host. A handler
// that names another destination, or forgets to name one, fails here instead of publishing with a fixed configuration.
export const configFor = <C>(host: { state: { values: unknown } }, config: () => C | undefined) => async (values: unknown): Promise<C | undefined> => {
  assert.deepEqual(values, SettingsSchema.parse(host.state.values), "the destination is chosen from the project's own settings");
  return config();
};
