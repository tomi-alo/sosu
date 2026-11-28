import { makeVerifier, makeChallenge } from './pkce'

const CLIENT_ID = '2291803383ab41138d22dd31342b3266' // public, not a secret
const REDIRECT_URI = 'http://127.0.0.1:8080/callback' // must match the dashboard exactly

const app = document.querySelector<HTMLDivElement>('#app')!

app.innerHTML = `
  <h1>sosu: Spotify login spike</h1>
  <button id="login">Log in with Spotify</button>
`

document.querySelector<HTMLButtonElement>('#login')!.addEventListener('click', async () => {
  const verifier = makeVerifier()
  localStorage.setItem('pkce_verifier', verifier) // keep it: the page reloads after Spotify

  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: 'code',
    redirect_uri: REDIRECT_URI,
    scope: 'user-read-private',
    code_challenge_method: 'S256',
    code_challenge: await makeChallenge(verifier),
  })

  window.location.href = `https://accounts.spotify.com/authorize?${params}`
})

const ticket = new URLSearchParams(window.location.search).get('code')

if (ticket) {
  console.log(ticket)
}