'use client';

import { useEffect, useId, useState } from 'react';
import { ExternalIcon } from '@/components/icons';
import { useViewerIdentity } from '@/components/viewer';
import { cn } from '@/lib/cn';
// The strips' data is in `lib/how-this-works.ts`, not here: a server page
// reading a constant from this `'use client'` module gets `undefined` (#420).
import type { HowThisWorksProps } from '@/lib/how-this-works';
import {
  HOW_THIS_WORKS_CHANGED,
  storedStripOpen,
  storeStripOpen,
  stripKey,
  type StripChange,
} from '@/lib/how-this-works-preferences';

/**
 * A short, collapsible account of what happens after a person acts on this
 * page. Open on a first visit; collapsing or opening it again is remembered
 * for this person in this browser.
 *
 * It draws open on the server and on the first client render, and reads what
 * is stored only after mount: the server cannot see this browser's storage,
 * and reading it during render would draw a different page than the server
 * sent.
 */
export function HowThisWorks({ strip, title, steps, link, className }: HowThisWorksProps & { className?: string }) {
  const identity = useViewerIdentity();
  const [open, setOpen] = useState(true);
  const id = useId();

  useEffect(() => {
    setOpen(storedStripOpen(strip, identity));
    if (identity === null) return;
    // Another strip of the same kind in this tab: take its state from the
    // event rather than storage, which may have refused the write.
    const onChange = (event: Event) => {
      const change = (event as CustomEvent<StripChange>).detail;
      if (change && change.strip === strip && change.identity === identity) setOpen(change.open);
    };
    // Another tab.
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === stripKey(strip, identity)) setOpen(storedStripOpen(strip, identity));
    };
    window.addEventListener(HOW_THIS_WORKS_CHANGED, onChange);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(HOW_THIS_WORKS_CHANGED, onChange);
      window.removeEventListener('storage', onStorage);
    };
  }, [strip, identity]);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    storeStripOpen(strip, identity, next);
  };

  return (
    <section className={cn('rounded-lg border border-edge bg-panel/40 px-4 py-2.5', className)} data-how-this-works={strip}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={toggle}
        className="flex w-full items-center gap-2 text-left text-[12px] font-semibold text-body hover:text-link"
      >
        <span aria-hidden="true" className="inline-block w-3 text-muted">
          {open ? '▾' : '▸'}
        </span>
        {title}
      </button>
      <div id={id} hidden={!open} className="mt-2">
        <ol className="list-decimal space-y-1 pl-8 text-[12px] text-soft">
          {steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <a
          href={link.href}
          target="_blank"
          rel="noreferrer"
          className="mt-2 ml-5 inline-flex items-center gap-1 text-[11.5px] text-link hover:underline"
        >
          {link.label}
          <ExternalIcon size={11} />
        </a>
      </div>
    </section>
  );
}
