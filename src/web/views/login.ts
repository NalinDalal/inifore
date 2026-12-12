import { escapeHtml } from './layout.ts';

export interface LoginInput {
  githubReady: boolean;
  allowLocalAuth: boolean;
  error: string | null;
  next: string | null;
  setupIncomplete: boolean;
}

export function renderLogin(input: LoginInput): string {
  const next = input.next ? `?next=${encodeURIComponent(input.next)}` : '';
  const methods: string[] = [];
  if (input.githubReady) {
    methods.push(`<a class="btn btn-primary btn-block" href="/auth/github${next}">Sign in with GitHub</a>`);
  }
  if (input.allowLocalAuth) {
    methods.push(`<form method="post" action="/auth/local">${input.next ? `<input type="hidden" name="next" value="${escapeHtml(input.next)}">` : ''}<button class="btn btn-block" type="submit">Continue as local operator</button></form>`);
  }
  if (methods.length === 0) {
    methods.push(`<div class="notice notice-warn small">No sign-in method is configured. Set the GitHub App OAuth variables, or <span class="mono">DRIFTLOCK_ALLOW_LOCAL_AUTH=1</span> for a local evaluation.</div>`);
  }

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sign in · DriftLock</title>
<link rel="stylesheet" href="/assets/app.css">
<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
</head>
<body>
<main class="login-wrap">
  <div class="login-card">
    <a class="brand" href="/" aria-label="DriftLock">
      <span class="brand-mark" aria-hidden="true"><span></span><span></span></span>
      <span class="brand-name">DriftLock</span>
    </a>
    <h1>Sign in</h1>
    <p class="subtitle">API drift detection and verified remediation for the providers your code depends on.</p>
    ${input.error ? `<div class="flash flash-danger">${escapeHtml(input.error)}</div>` : ''}
    <div class="login-methods">${methods.join('')}</div>
    <p class="footer-note">DriftLock reads repository code to detect API usage and opens draft pull requests only after a fix passes deterministic proof gates. It never merges or deploys.</p>
  </div>
</main>
</body>
</html>`;
}
