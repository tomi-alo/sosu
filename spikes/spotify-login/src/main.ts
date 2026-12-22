import { makeVerifier, makeChallenge } from "./pkce";
import { callSpotify } from "./api";
import { cleanTitle } from "../../spotify-match/clean"; // the same cleaner the terminal script uses
import { isMatch } from "../../spotify-match/match";

const CLIENT_ID = "2291803383ab41138d22dd31342b3266"; // public, not a secret
const REDIRECT_URI = "http://127.0.0.1:8080/callback"; // must match the dashboard exactly

const app = document.querySelector<HTMLDivElement>("#app")!;

app.innerHTML = `
  <h1>sosu: Spotify login spike</h1>
  <button id="login">Log in with Spotify</button>
`;

document
  .querySelector<HTMLButtonElement>("#login")!
  .addEventListener("click", async () => {
    const verifier = makeVerifier();
    localStorage.setItem("pkce_verifier", verifier); // keep it: the page reloads after Spotify

    const params = new URLSearchParams({
      client_id: CLIENT_ID,
      response_type: "code",
      redirect_uri: REDIRECT_URI,
      // scopes = the doors this token may open, space-separated
      scope: [
        "user-read-private", // GET /me
        "playlist-modify-private", // create Car Mix + add songs (private playlist)
        "playlist-modify-public", // same, if a playlist is public
        "user-modify-playback-state", // play + add to queue
        "user-read-playback-state", // list devices (new for the device test)
      ].join(" "),
      code_challenge_method: "S256",
      code_challenge: await makeChallenge(verifier),
    });

    window.location.href = `https://accounts.spotify.com/authorize?${params}`;
  });

const ticket = new URLSearchParams(window.location.search).get("code");

const verifier = localStorage.getItem("pkce_verifier");

if (ticket && verifier) {
  const letter = new URLSearchParams({
    grant_type: "authorization_code",
    code: ticket,
    code_verifier: verifier,
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
  });

  const response = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: letter,
  });

  const data = await response.json();

  if (data.access_token) {
    localStorage.setItem("access_token", data.access_token); // keep the key card across reloads
  }
  if (data.refresh_token) {
    localStorage.setItem("refresh_token", data.refresh_token); // the master key, kept only for the rotation test
  }
  localStorage.removeItem("pkce_verifier"); // the secret is single-use, done with it
  history.replaceState(null, "", "/"); // wipe ?code= from the URL so a reload doesn't re-send a used ticket
}

// Spike-only: show on the page whether we hold a key card
const saved = localStorage.getItem("access_token");
app.insertAdjacentHTML(
  "beforeend",
  `<p>Key card: ${saved ? "yes" : "no, log in"}</p>
   <button id="me">GET /me</button>
   <button id="search10">search, limit 10</button>
   <button id="search11">search, limit 11</button>
   <button id="create">create "sosu test" playlist</button>
   <button id="add">add first search result to it</button>
   <button id="top">artist top tracks</button>
   <button id="queue">add song to queue</button>
   <button id="play">play "sosu test"</button>
   <button id="devices">list my devices</button>
   <button id="transfer">move playback to first device</button>
   <button id="load">load her songs</button>
   <button id="find">search her first song</button>
   <button id="all">match ALL her songs</button>
   <button id="rotation">rotation test (renew twice with the old master key)</button>
   <pre id="out"></pre>`, // #out = where call results will show
);

// Rotation test: does renewing kill the old master key? Prints statuses and yes/no only, never a token.
document.querySelector("#rotation")!.addEventListener("click", async () => {
  const out = document.querySelector("#out")!;
  const old = localStorage.getItem("refresh_token"); // master key #1
  if (!old) {
    out.textContent = 'No master key saved. Press "Log in with Spotify" first.';
    return;
  }

  // one renewal call: trade a master key for a new key card
  const renew = async (masterKey: string) => {
    const response = await fetch("https://accounts.spotify.com/api/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: masterKey,
        client_id: CLIENT_ID,
      }),
    });
    return { status: response.status, data: await response.json() };
  };

  const first = await renew(old); // renewal 1, with master key #1
  const newMaster = first.data.refresh_token as string | undefined; // only present if Spotify sent a new one
  if (newMaster) localStorage.setItem("refresh_token", newMaster); // keep the newest master key, in case Spotify killed #1

  const second = await renew(old); // renewal 2, with the SAME old master key #1

  out.textContent =
    `Renewal 1 with key #1: HTTP ${first.status}\n` +
    `Spotify sent a NEW master key: ${newMaster ? "yes" : "no"}\n` +
    `New one differs from #1: ${newMaster ? (newMaster !== old ? "yes" : "no (same)") : "n/a"}\n\n` +
    `Renewal 2 with the OLD key #1 again: HTTP ${second.status}` +
    (second.data.error ? ` (${second.data.error})` : "") + // e.g. invalid_grant; Spotify's error name, not a secret
    `\n\nOld key still works after renewal: ${
      first.status !== 200
        ? "INCONCLUSIVE (renewal 1 failed)"
        : second.status === 200
          ? "YES"
          : second.data.error === "invalid_grant"
            ? "NO"
            : "INCONCLUSIVE (renewal 2 failed for another reason)"
    }`;
});

// Match every song, one at a time, and sort them into two piles.
document.querySelector("#all")!.addEventListener("click", async () => {
  const out = document.querySelector("#out")!;
  if (songs.length === 0) {
    out.textContent = 'Press "load her songs" first.';
    return;
  }
  let matched = 0;
  const missed: string[] = []; // the "couldn't match" pile
  const loose: string[] = []; // matched, but more than 500 ms apart: check these by ear

  for (const song of songs) {
    // of = the songs themselves
    const q = encodeURIComponent(`${cleanTitle(song.title)} ${song.artist}`);
    const data = await callSpotify("GET", `/search?q=${q}&type=track&limit=10`);
    if (!data?.tracks) return; // Spotify refused: stop, and leave its error on screen

    // keep only the matches, closest length first, so good[0] is the best one
    const good = data.tracks.items
      .filter((t: any) => isMatch(song, t))
      .sort(
        (a: any, b: any) =>
          Math.abs(a.duration_ms - song.ms) - Math.abs(b.duration_ms - song.ms),
      );

    if (good[0]) {
      matched++;
      const gap = Math.abs(good[0].duration_ms - song.ms);
      if (gap > 500) loose.push(`${gap} ms | ${song.title} → ${good[0].name}`);
    } else {
      const top = data.tracks.items[0]; // what Spotify offered first, to see WHY we missed
      missed.push(
        `HERS: ${song.title} | ${song.artist} | ${song.ms}\n` +
          ` TOP: ${top ? `${top.name} | ${top.artists[0].name} | ${top.duration_ms}` : "nothing"}`,
      );
    }
    out.textContent = `Searched ${matched + missed.length} of ${songs.length}...`;
    await new Promise((done) => setTimeout(done, 300)); // short pause: don't flood Spotify
  }

  out.textContent =
    `Matched ${matched} of ${songs.length}. Missed ${missed.length}.\n\n` +
    `CHECK THESE (${loose.length} matched, over 500 ms apart):\n${loose.join("\n")}\n\n` +
    `MISSED:\n\n${missed.join("\n\n")}`;
});

// Spike 3: read the note scrape.ts left in public/songs.json, and clean a title only when we use it.
let songs: { title: string; artist: string; ms: number }[] = []; // her songs, empty until loaded

document.querySelector("#load")!.addEventListener("click", async () => {
  const response = await fetch("/songs.json"); // public/ is served from the top of the site
  songs = await response.json(); // text → real list
  const first = songs[0];
  document.querySelector("#out")!.textContent =
    `Loaded ${songs.length} songs\n` +
    `Saved title:   ${first.title}\n` + // exactly as Apple wrote it
    `Cleaned title: ${cleanTitle(first.title)}`; // cleaned right here; the saved one is untouched
});

// Step 3: ask Spotify for candidates for ONE song, and show only what we need to judge them.
document.querySelector("#find")!.addEventListener("click", async () => {
  const song = songs[0]; // press "load her songs" first, or this list is empty
  const q = encodeURIComponent(`${cleanTitle(song.title)} ${song.artist}`); // make spaces etc. safe for a URL
  const data = await callSpotify("GET", `/search?q=${q}&type=track&limit=10`);

  const lines = data.tracks.items.map(
    (t: any) =>
      `${isMatch(song, t) ? "YES" : "no "} | ${t.name} | ${t.artists[0].name} | ${t.duration_ms} ms`, // one line per candidate
  );
  document.querySelector("#out")!.textContent =
    `Hers: ${song.title} | ${song.artist} | ${song.ms} ms\n\n` +
    lines.join("\n");
});

// One button per Spotify door. Each just calls the helper with method + path.
document
  .querySelector("#me")!
  .addEventListener("click", () => callSpotify("GET", "/me"));

// q = what to search for, type = only tracks, limit = how many results (docs say dev mode max is 10)
let songUri = ""; // filled by search: which song to add (e.g. "spotify:track:0VjIjW4...")
let playlistId = "0SqtB4NniV0PQtkUE02yRq"; // the "sosu test" we already made; create overwrites it
let artistId = ""; // filled by search: the song's artist
let deviceId = ""; // filled by "list my devices": the first device Spotify knows about

document.querySelector("#search10")!.addEventListener("click", async () => {
  const data = await callSpotify(
    "GET",
    "/search?q=Blinding%20Lights&type=track&limit=10",
  );
  songUri = data.tracks.items[0].uri; // remember the first result for the add button
  artistId = data.tracks.items[0].artists[0].id; // ...and its first artist, for top tracks
});

// New dev-mode address: POST /me/playlists (the old /users/{id}/playlists was removed)
document.querySelector("#create")!.addEventListener("click", async () => {
  const data = await callSpotify("POST", "/me/playlists", {
    name: "sosu test",
    public: false, // private, so the playlist-modify-private scope covers it
  });
  playlistId = data.id; // Spotify's id for the new playlist
});

// New dev-mode address: /items (was /tracks). Body = a list of song URIs.
document
  .querySelector("#add")!
  .addEventListener("click", () =>
    callSpotify("POST", `/playlists/${playlistId}/items`, { uris: [songUri] }),
  );

// Docs say this door was REMOVED for dev mode. One call to prove it.
document
  .querySelector("#top")!
  .addEventListener("click", () =>
    callSpotify("GET", `/artists/${artistId}/top-tracks`),
  );

// Queue takes the song in the URL (?uri=...), not in a body. encodeURIComponent makes the ":" URL-safe.
document
  .querySelector("#queue")!
  .addEventListener("click", () =>
    callSpotify("POST", `/me/player/queue?uri=${encodeURIComponent(songUri)}`),
  );

// Play = PUT (change the player's state). context_uri = play this whole playlist, from the top.
document.querySelector("#play")!.addEventListener("click", () =>
  callSpotify("PUT", "/me/player/play", {
    context_uri: `spotify:playlist:${playlistId}`,
  }),
);
document
  .querySelector("#search11")!
  .addEventListener("click", () =>
    callSpotify("GET", "/search?q=Blinding%20Lights&type=track&limit=11"),
  );

// Which devices does Spotify see right now? (phone, PC, speakers...) Needs scope user-read-playback-state.
document.querySelector("#devices")!.addEventListener("click", async () => {
  const data = await callSpotify("GET", "/me/player/devices");
  deviceId = data?.devices?.[0]?.id ?? ""; // ?. = stop safely if something is missing, ?? = fallback value
});

// "Transfer playback": tell Spotify to make this device the active one. play: true = start playing there.
document
  .querySelector("#transfer")!
  .addEventListener("click", () =>
    callSpotify("PUT", "/me/player", { device_ids: [deviceId], play: true }),
  );
