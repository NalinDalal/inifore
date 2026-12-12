const POLL_MS = 1200;

function text(node, value) {
  if (node) node.textContent = value;
}

async function pollJob(element) {
  const jobId = element.getAttribute('data-job');
  if (!jobId) return;
  let stopped = false;
  try {
    const response = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`, {
      headers: { Accept: 'application/json' },
      credentials: 'same-origin',
    });
    if (!response.ok) {
      if (response.status === 404) stopped = true;
      text(element.querySelector('[data-job-message]'), response.status === 401 ? 'sign in to continue' : 'status unavailable');
    } else {
      const job = await response.json();
      const percent = Number(job.progress) || 0;
      const bar = element.querySelector('[data-job-bar]');
      if (bar) bar.style.width = `${percent}%`;
      text(element.querySelector('[data-job-progress]'), `${percent}%`);
      text(element.querySelector('[data-job-message]'), job.message || job.status);
      element.classList.toggle('is-done', job.status === 'succeeded');
      element.classList.toggle('is-failed', job.status === 'failed');
      if (job.status === 'succeeded' || job.status === 'failed') {
        stopped = true;
        if (element.getAttribute('data-job-reload') === '1') {
          setTimeout(() => window.location.reload(), 700);
        }
      }
    }
  } catch {
    text(element.querySelector('[data-job-message]'), 'connection lost; retrying');
  }
  if (!stopped) setTimeout(() => pollJob(element), POLL_MS);
}

for (const element of document.querySelectorAll('[data-job]')) {
  pollJob(element);
}

for (const element of document.querySelectorAll('[data-confirm]')) {
  element.addEventListener('submit', (event) => {
    const message = element.getAttribute('data-confirm') || 'Are you sure?';
    if (!window.confirm(message)) event.preventDefault();
  });
}

for (const form of document.querySelectorAll('form[data-busy]')) {
  form.addEventListener('submit', () => {
    const button = form.querySelector('button[type="submit"]');
    if (button) {
      button.disabled = true;
      button.dataset.label = button.textContent || '';
      button.textContent = 'Working…';
    }
  });
}
