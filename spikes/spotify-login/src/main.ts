import { makeVerifier, makeChallenge } from "./pkce";
import { callSpotify } from "./api";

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

if (ticket) {
  console.log(ticket);
}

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
  console.log(data);

  if (data.access_token) {
    localStorage.setItem("access_token", data.access_token); // keep the key card across reloads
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
   <pre id="out"></pre>`, // #out = where call results will show
);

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
