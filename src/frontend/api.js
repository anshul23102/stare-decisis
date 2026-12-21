// Every UI call to the backend goes through here.
//
// After an upgrade (or on a brand-new install) the database is brought up to date by a background job. While
// that runs, resolvers answer { migrating: true } instead of failing. `call` waits and retries quietly, so the
// person sees a spinner for a short moment rather than an error.

import { invoke } from '@forge/bridge';

const WAIT_MS = 4000;
const MAX_ATTEMPTS = 45; // about three minutes, far longer than a migration takes

export async function call(name, payload) {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const result = await invoke(name, payload);
    if (!result || !result.migrating) return result;
    await new Promise((resolve) => setTimeout(resolve, WAIT_MS));
  }
  return { error: 'Stare Decisis is still updating its database. Please reload in a minute.' };
}
