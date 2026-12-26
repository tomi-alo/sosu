// Called by the database timer with its own password, or by one of us to hurry it up.
import { requirePerson, serve } from "../_shared/http.ts";
import { tick } from "../_shared/tick.ts";

const SECRET = Deno.env.get("TICK_SECRET");

serve(async (request) => {
  const timer = !!SECRET && request.headers.get("x-tick-secret") === SECRET;
  if (!timer) await requirePerson(request);
  return await tick(timer);
});
