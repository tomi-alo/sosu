// connect: Tomi's phone hands over a login code. check: is the login alive? status: what do we know?
import { requirePerson, serve, SosuError } from "../_shared/http.ts";
import { accessToken, connect, forPerson, login } from "../_shared/spotify.ts";
import { SERVICE } from "../_shared/words.ts";

serve(async (request, body) => {
  const person = await requirePerson(request);

  if (body.action === "connect") {
    if (person.service !== SERVICE.spotify) throw new SosuError("not_allowed", "Only Tomi can connect Spotify.", 403);
    const { code, code_verifier, redirect_uri } = body;
    if (![code, code_verifier, redirect_uri].every((v) => typeof v === "string" && v)) {
      throw new SosuError("bad_request", "The Spotify login is incomplete.");
    }
    await connect(code, code_verifier, redirect_uri);
    return { connected: true };
  }

  if (body.action === "check") {
    try {
      await accessToken();
    } catch (error) {
      throw forPerson(error, person);
    }
    return { connected: true };
  }

  const row = await login();
  return { connected: !!row, needs_reconnect: !!row?.needs_reconnect };
});
