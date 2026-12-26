// How every function answers: check who is asking, then reply with data or a plain-words error.
import { createClient } from "npm:@supabase/supabase-js@2";
import { UUID } from "./words.ts";

export const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

// An error whose message is safe to show on a phone.
export class SosuError extends Error {
  constructor(public code: string, message: string, public status = 400) {
    super(message);
  }
}

export type Person = { id: string; service: "spotify" | "apple" };

export async function requirePerson(request: Request): Promise<Person> {
  const token = request.headers.get("Authorization")?.replace(/^Bearer /, "") ?? "";
  const { data } = await db.auth.getUser(token);
  if (!data.user) throw new SosuError("signed_out", "Sign in first.", 401);
  const person = ok(await db.from("people").select("service").eq("user_id", data.user.id).maybeSingle());
  if (!person) throw new SosuError("not_allowed", "This account is not part of sosu.", 403);
  return { id: data.user.id, service: person.service };
}

export async function requireMember(person: Person, mixId: unknown): Promise<string> {
  if (typeof mixId !== "string" || !UUID.test(mixId)) {
    throw new SosuError("bad_request", "Which Mix?");
  }
  const member = ok(await db.from("mix_members").select("mix_id").eq("mix_id", mixId).eq("user_id", person.id).maybeSingle());
  if (!member) throw new SosuError("no_such_mix", "You are not in that Mix.", 404);
  return mixId;
}

// supabase-js returns errors instead of throwing them; this throws, so none is ignored by accident.
export function ok<T>(reply: { data: T; error: { code?: string } | null }): T {
  if (reply.error) throw new Error(`database error ${reply.error.code ?? "unknown"}`);
  return reply.data;
}

export function serve(handler: (request: Request, body: any) => Promise<unknown>) {
  Deno.serve(async (request) => {
    try {
      const body = await request.json().catch(() => ({}));
      return Response.json((await handler(request, body ?? {})) ?? {});
    } catch (error) {
      if (error instanceof SosuError) {
        return Response.json({ error: { code: error.code, message: error.message } }, { status: error.status });
      }
      // Only our own database messages are printed: other errors can carry parts of a request, tokens included.
      const safe = error instanceof Error && error.message.startsWith("database error") ? error.message : (error as Error)?.name;
      console.error("unexpected:", safe);
      return Response.json({ error: { code: "server_error", message: "Something went wrong." } }, { status: 500 });
    }
  });
}
