import type { ReactNode } from 'react';
import { Button, EmptyState, PageHead } from '../components/AppUi.tsx';

/** Route that does not exist. */
export function NotFoundPage(): ReactNode {
  return (
    <>
      <PageHead title="Page not found" sub="This route does not exist in Inifore." />
      <EmptyState
        label="Nothing here"
        body="The page you asked for does not exist. The routes are Overview, API changes, Repositories, Pull requests, and Settings."
        action={
          <Button variant="primary" href="#/">
            Back to overview
          </Button>
        }
      />
    </>
  );
}
