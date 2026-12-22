// A pretend Spotify and Apple Music on this PC. The served functions call it instead of the real ones.
// Every token it hands out contains "SECRET-", so a leak into a reply or a log is easy to spot.
import { createServer } from "node:http";

export type Call = { method: string; path: string; query: URLSearchParams; body: any; headers: Record<string, any> };
export type Answer = { status?: number; body?: unknown; text?: string } | "hang";
type Handler = (call: Call) => Answer | undefined | Promise<Answer | undefined>;

export async function startFake() {
  const calls: Call[] = [];
  let overrides: Handler[] = [];
  let defaults: Handler[] = [];

  const server = createServer(async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const url = new URL(request.url!, "http://fake");
    const form = String(request.headers["content-type"]).includes("x-www-form-urlencoded");
    const body = !raw ? null : form ? Object.fromEntries(new URLSearchParams(raw)) : JSON.parse(raw);
    const call = { method: request.method!, path: url.pathname, query: url.searchParams, body, headers: request.headers };
    calls.push(call);

    for (const handler of [...overrides, ...defaults]) {
      const answer = await handler(call);
      if (answer === undefined) continue;
      if (answer === "hang") return; // never reply: "no answer"
      response.writeHead(answer.status ?? 200, { "Content-Type": answer.text ? "text/html" : "application/json" });
      return response.end(answer.text ?? (answer.body === undefined ? "" : JSON.stringify(answer.body)));
    }
    response.writeHead(404, { "Content-Type": "application/json" });
    response.end('{"error":"the fake has no such door"}');
  });
  await new Promise<void>((done) => server.listen(8765, "127.0.0.1", done));

  const on = (route: string, answer: Answer | Handler): Handler => (call) =>
    `${call.method} ${call.path}` === route ? (typeof answer === "function" ? answer(call) : answer) : undefined;

  let issued = 0;
  defaults.push(
    on("POST /accounts/api/token", (call) => ({
      body: {
        access_token: `SECRET-access-${++issued}`,
        expires_in: 3600,
        token_type: "Bearer",
        ...(call.body.grant_type === "authorization_code" ? { refresh_token: "SECRET-refresh-first" } : {}),
      },
    })),
  );

  return {
    calls,
    // Replace the normal behaviour of one door, e.g. on("POST /accounts/api/token", { status: 503 })
    on: (route: string, answer: Answer | Handler) => void overrides.unshift(on(route, answer)),
    addDefault: (handler: Handler) => void defaults.push(handler),
    reset() {
      calls.length = 0;
      overrides = [];
    },
    to: (route: string) => calls.filter((call) => `${call.method} ${call.path}` === route),
    close: () => new Promise((done) => {
      server.closeAllConnections();
      server.close(done);
    }),
  };
}
export type Fake = Awaited<ReturnType<typeof startFake>>;
