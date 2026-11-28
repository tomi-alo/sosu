export async function callSpotify(method: string, path: string, body?: object) {
  const access_token = localStorage.getItem("access_token");

  const response = await fetch("https://api.spotify.com/v1" + path, {
    method: method,
    headers: {
      Authorization: `Bearer ${access_token}`, // backticks + ${} = put the variable's VALUE in the text
      "Content-Type": "application/json", // we send JSON, not a form like in 1a
    },
    body: body ? JSON.stringify(body) : undefined, // only send a body if one was passed
  });

  // Trap: play and queue reply "204 No Content" = an EMPTY body, and response.json() crashes on empty.
  // So read it as plain text first, and only turn it into JSON if there's something there.
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;

  // Show it on the page: status line, then the reply, pretty-printed (2 = indent by 2 spaces)
  const out = document.querySelector<HTMLPreElement>("#out")!;
  out.textContent = `${method} ${path} → ${response.status}\n\n${JSON.stringify(data, null, 2)}`;

  return data; // so later calls can use the reply (e.g. the new playlist's id)
}
