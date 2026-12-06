import { createClient } from '@supabase/supabase-js'

const env = import.meta.env
const supabase = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY, {
  // PKCE + explicit exchange in /auth/callback, as the RFC describes
  auth: { flowType: 'pkce', detectSessionInUrl: false },
})

const app = document.getElementById('app')
const path = location.pathname

// Only same-origin paths, so `next` cannot be used as an open redirect (a bare startsWith('/') check lets `/\\evil.com` through)
function safeNext(next) {
  const u = new URL(next || '/', location.origin)
  return u.origin === location.origin ? u.pathname + u.search : '/'
}

// Untrusted strings (URL error text, IdP email) are escaped before going into innerHTML
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

async function login(prompt) {
  const next = location.pathname + location.search
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'custom:zitadel',
    options: {
      redirectTo: `${location.origin}/auth/callback?next=${encodeURIComponent(next)}`,
      queryParams: prompt ? { prompt } : undefined,
    },
  })
  if (error) renderError(error.message)
}

async function logout() {
  await supabase.auth.signOut()
  // shortcut: Zitadel's end_session path is hardcoded instead of read from discovery; fine while Zitadel is the only IdP
  const url = new URL(`${env.VITE_ZITADEL_ISSUER}/oidc/v1/end_session`)
  url.searchParams.set('client_id', env.VITE_ZITADEL_CLIENT_ID)
  url.searchParams.set('post_logout_redirect_uri', `${location.origin}/`)
  location.href = url
}

function renderError(message) {
  app.innerHTML = `<h1>${env.VITE_APP_NAME}</h1><p class="err">${esc(message)}</p><p><a href="/">Home</a></p>`
}

function render(user) {
  app.innerHTML = `
    <h1>${env.VITE_APP_NAME}</h1>
    <nav><a href="/">Home</a><a href="/protected">Protected page</a><a href="${env.VITE_OTHER_APP_URL}">Open other app</a></nav>
    ${path === '/protected' ? `<h2>Protected</h2><p>You reached the protected page as ${esc(user.email)}.</p>` : ''}
    ${user
      ? `<p>Logged in as <b>${esc(user.email)}</b></p>
         <pre>${JSON.stringify({ supabase_user_id: user.id, identities: user.identities.map((i) => ({ provider: i.provider, provider_user_id: i.id })) }, null, 2)}</pre>
         <button id="logout">Log out</button>`
      : `<p>Not logged in.</p><button id="login">Log in</button><button id="signup">Sign up</button>`}
  `
  document.getElementById('login')?.addEventListener('click', () => login())
  document.getElementById('signup')?.addEventListener('click', () => login('create'))
  document.getElementById('logout')?.addEventListener('click', logout)
}

async function boot() {
if (path === '/auth/callback') {
  const params = new URLSearchParams(location.search)
  const code = params.get('code')
  if (!code) {
    renderError(params.get('error_description') || params.get('error') || 'No code in callback')
  } else {
    const { error } = await supabase.auth.exchangeCodeForSession(code)
    if (error) renderError(error.message)
    else location.replace(safeNext(params.get('next')))
  }
} else {
  // getUser() asks the server, so a deleted or disabled user is locked out at once; getSession() only reads the cached token
  const { data: { user } } = await supabase.auth.getUser()
  if (path === '/protected' && !user) await login() // route guard: protected page starts the login
  else render(user)
}
}

boot()
