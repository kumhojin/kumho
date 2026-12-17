import { createHandler } from './core.mjs';

// Deploy with Verify JWT disabled; this endpoint requires its own long secret token.
// No schedule is created by deployment. Validation mode is the default.
Deno.serve(createHandler({ env: (name: string) => Deno.env.get(name) }));
