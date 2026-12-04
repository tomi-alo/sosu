// Spike 2 (tiny): can a script read the songs from a public Apple Music playlist link?
// Run: node scrape.ts "<playlist link>"   (Node 24 runs .ts files directly)
import { cleanTitle } from "../spotify-match/clean.ts";
import { writeFileSync } from "node:fs"; // fs = "file system", Node's built-in tool for files

const url = process.argv[2]; // the link you typed after the file name
if (!url) throw new Error("Give a playlist link: node scrape.ts <link>"); // fail loudly, not silently

const res = await fetch(url); // download the page, like a browser would (no login)
if (!res.ok) throw new Error(`Apple replied ${res.status}`); // 404 = bad link, 403 = blocked, etc.
const html = await res.text(); // the whole page as one long string of HTML

console.log("Page size:", html.length, "characters");
console.log(
  'Times the text says "artistName":',
  html.split('"artistName"').length - 1,
);

// Apple hides the page's data in one <script id="serialized-server-data"> tag, as JSON.
const match = html.match(
  /<script[^>]*id="serialized-server-data"[^>]*>(.*?)<\/script>/s,
);
if (!match) throw new Error("No data block found. Apple changed the page?"); // fragile part: fail loudly
const data = JSON.parse(match[1]); // text → a real JS object we can walk through

// The page is split into "sections". The song list is the section whose items have an artistName.
const sections = data.data[0].data.sections;
const songSection = sections.find((s: any) => s.items?.[0]?.artistName);
if (!songSection) throw new Error("0 songs found"); // the "0 songs = loud error" rule from the arch review

// Turn each Apple item into our own small object: { title, artist, ms }.
const songs = songSection.items.map((item: any) => ({
  // for each Apple item, make a new object:
  title: item.title, //   ourName: Apple's value
  artist: item.artistName, //   Apple says artistName, we say artist
  ms: item.duration, //   length in milliseconds (209680 = 3:29)
}));

console.log(`Found ${songs.length} songs. First 3:`);
console.log(songs.slice(0, 3));

const leftovers = songs
  .map((s: any) => cleanTitle(s.title))
  .filter((t: string) => t.includes("(") || t.includes("["));

console.log(`${leftovers.length} titles still have brackets:`);
console.log(leftovers.join("\n")); // one title per line

// Save the songs to a file, so the browser spike (which has the Spotify login) can read them.
writeFileSync(
  "../spotify-login/public/songs.json", // where to write (from the apple-scrape folder)
  JSON.stringify(songs, null, 2), // the list turned into text; 2 = indent so you can read it
);
console.log("Saved songs.json");
