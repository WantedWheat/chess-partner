// Cloudflare Workers entry point. `env` holds the Worker's variables and secrets.
import { handle } from './handler.js';

export default {
  fetch: (request, env) => handle(request, env),
};
