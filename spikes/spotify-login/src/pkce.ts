// PKCE helpers: make the secret (verifier) and its scrambled version (challenge).

// Random secret the app keeps. 64 random bytes -> 86 characters (Spotify allows 43 to 128).
export function makeVerifier(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(64));
  return base64url(bytes);
}

// One-way scramble (SHA-256) of the verifier. This is the part Spotify sees first.
export async function makeChallenge(verifier: string): Promise<string> {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  return base64url(new Uint8Array(hash));
}

// Turn bytes into URL-safe text: base64, then swap the 3 characters that break URLs.
function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}
