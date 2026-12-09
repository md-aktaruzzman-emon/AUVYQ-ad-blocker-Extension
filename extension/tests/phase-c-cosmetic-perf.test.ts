import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const injectorSrc = readFileSync(resolve(__dirname, '../content/cosmetic-injector.js'), 'utf8');

function createDomSimulation() {
  let docQueryCount = 0;
  let observerCallback: ((mutations: Array<{ addedNodes: unknown[] }>) => void) | null = null;
  const reportedCounts: number[] = [];

  class FakeElement {
    nodeType = 1;
    tagName: string;
    id = '';
    className = '';
    isConnected = true;
    children: FakeElement[] = [];
    parentElement: FakeElement | null = null;
    attributes: Record<string, string> = {};
    styleProps: Record<string, string> = {};
    textContent = '';
    type = '';

    constructor(tagName: string, opts?: { id?: string; className?: string; children?: FakeElement[] }) {
      this.tagName = tagName.toUpperCase();
      if (opts?.id) this.id = opts.id;
      if (opts?.className) this.className = opts.className;
      if (opts?.children) {
        for (const c of opts.children) {
          c.parentElement = this;
          this.children.push(c);
        }
      }
    }

    appendChild(child: FakeElement) {
      child.parentElement = this;
      this.children.push(child);
      return child;
    }

    contains(node: FakeElement | null): boolean {
      if (!node) return false;
      if (node === this) return true;
      return this.children.some((c) => c.contains(node));
    }

    remove() {
      if (this.parentElement) {
        this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
      }
    }

    getAttribute(k: string) {
      return this.attributes[k] ?? null;
    }

    matches(selector: string): boolean {
      return selector.split(',').some((part) => {
        const s = part.trim();
        if (!s) return false;
        if (s.startsWith('.')) {
          return this.className.split(/\s+/).includes(s.slice(1));
        }
        if (s.startsWith('#')) {
          return this.id === s.slice(1);
        }
        if (s === 'ins.adsbygoogle') {
          return this.tagName === 'INS' && this.className.split(/\s+/).includes('adsbygoogle');
        }
        return false;
      });
    }

    querySelectorAll(selector: string): FakeElement[] {
      const out: FakeElement[] = [];
      const walk = (node: FakeElement) => {
        for (const c of node.children) {
          if (c.matches(selector)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }

    style = {
      setProperty: (k: string, v: string) => {
        this.styleProps[k] = v;
      }
    };
  }

  const head = new FakeElement('HEAD');
  const body = new FakeElement('BODY');
  const root = new FakeElement('HTML', { children: [head, body] });
  const domListeners = new Map<string, Array<() => void>>();

  class FakeMutationObserver {
    cb: (mutations: Array<{ addedNodes: unknown[] }>) => void;
    constructor(cb: (mutations: Array<{ addedNodes: unknown[] }>) => void) {
      this.cb = cb;
      if (!observerCallback) observerCallback = cb;
    }
    observe(target: unknown, opts: { subtree?: boolean }) {
      if (target === root && opts?.subtree) observerCallback = this.cb;
    }
    disconnect() {
      // noop
    }
  }

  const idleQueue: Array<() => void> = [];
  const rafQueue: Array<() => void> = [];

  const sandbox: Record<string, unknown> = {
    location: { protocol: 'https:', hostname: 'news.example.com', href: 'https://news.example.com/article', origin: 'https://news.example.com' },
    history: { pushState: () => {}, replaceState: () => {} },
    MutationObserver: FakeMutationObserver,
    HTMLInputElement: class {},
    crypto: { randomUUID: () => '12345678-1234-4123-8123-123456789abc' },
    Date,
    Set,
    WeakSet,
    Map,
    Array,
    Object,
    Promise,
    Error,
    requestAnimationFrame: (cb: () => void) => {
      rafQueue.push(cb);
      return rafQueue.length;
    },
    requestIdleCallback: (cb: () => void) => {
      idleQueue.push(cb);
      return idleQueue.length;
    },
    setTimeout: (cb: () => void, ms?: number) => {
      if ((ms ?? 0) <= 100) rafQueue.push(cb);
      return 1;
    },
    clearTimeout: () => {},
    chrome: {
      storage: {
        local: {
          get: (_k: string, cb: (r: Record<string, unknown>) => void) => cb({})
        }
      },
      runtime: {
        sendMessage: async (msg: { type: string; payload?: { count?: number } }) => {
          if (msg.type === 'GET_COSMETIC') {
            return { success: true, data: { enabled: true, css: '', selectors: ['.dynamic-ad-card'] } };
          }
          if (msg.type === 'REPORT_COSMETIC' && typeof msg.payload?.count === 'number') {
            reportedCounts.push(msg.payload.count);
            return { success: true, data: {} };
          }
          return { success: true, data: {} };
        }
      }
    },
    document: {
      head,
      documentElement: root,
      readyState: 'interactive',
      forms: [],
      createElement: (tag: string) => new FakeElement(tag),
      querySelectorAll: (selector: string) => {
        docQueryCount += 1;
        return root.querySelectorAll(selector);
      },
      addEventListener: (ev: string, fn: () => void) => {
        const arr = domListeners.get(ev) ?? [];
        arr.push(fn);
        domListeners.set(ev, arr);
      }
    },
    addEventListener: () => {}
  };
  sandbox.window = sandbox;

  vm.runInNewContext(injectorSrc, sandbox);

  return {
    FakeElement,
    body,
    getDocQueryCount: () => docQueryCount,
    resetDocQueryCount: () => {
      docQueryCount = 0;
    },
    flushScheduledWork: async () => {
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 0));
      while (rafQueue.length > 0 || idleQueue.length > 0) {
        const fn = rafQueue.shift() ?? idleQueue.shift();
        fn?.();
      }
    },
    emitMutation: (nodes: unknown[]) => {
      observerCallback?.([{ addedNodes: nodes }]);
    },
    getReportedCounts: () => reportedCounts
  };
}

describe('Phase C (Task C3) — Cosmetic Observer Performance & Dynamic Subtree Filtering', () => {
  it('avoids 100-query full-document scans on boot and does zero full-document querySelectorAll sweeps during DOM mutations while collapsing nested dynamic ads', async () => {
    vi.restoreAllMocks();
    const sim = createDomSimulation();
    await sim.flushScheduledWork();

    // Initial scan must NOT perform 100 individual document.querySelectorAll sweeps
    expect(sim.getDocQueryCount()).toBeLessThanOrEqual(12);

    sim.resetDocQueryCount();

    // Now simulate an infinite-scroll wrapper containing a nested ad node
    const nestedAd = new sim.FakeElement('DIV', { className: 'dynamic-ad-card' });
    const feedWrapper = new sim.FakeElement('SECTION', { children: [nestedAd] });
    sim.body.appendChild(feedWrapper);
    sim.emitMutation([feedWrapper]);

    await sim.flushScheduledWork();

    // Active mutations must NEVER re-scan the entire document via document.querySelectorAll
    expect(sim.getDocQueryCount()).toBe(0);
    // And the nested ad card inside the added wrapper must still be collapsed!
    expect(nestedAd.styleProps['display']).toBe('none');
  });

  it('handles 2,000+ DOM nodes and repeated mutation bursts with 0 document sweeps while leaving legitimate content visible', async () => {
    const sim = createDomSimulation();
    // Seed 2,000 pre-existing legitimate article nodes before initial scan
    const legitNodes: InstanceType<typeof sim.FakeElement>[] = [];
    for (let i = 0; i < 2000; i++) {
      const p = new sim.FakeElement('ARTICLE', { className: `story-item-${i % 10}` });
      sim.body.appendChild(p);
      legitNodes.push(p);
    }
    await sim.flushScheduledWork();
    expect(sim.getDocQueryCount()).toBeLessThanOrEqual(12);
    sim.resetDocQueryCount();

    const start = performance.now();
    // 40 rapid infinite-scroll batches mixing legitimate stories and ad containers
    const insertedAds: InstanceType<typeof sim.FakeElement>[] = [];
    for (let b = 0; b < 40; b++) {
      const ad = new sim.FakeElement('DIV', { className: 'ad-banner' });
      const story = new sim.FakeElement('SECTION', {
        className: 'editorial-block',
        children: [new sim.FakeElement('SPAN', { className: 'headline' }), ad]
      });
      sim.body.appendChild(story);
      insertedAds.push(ad);
      legitNodes.push(story);
      sim.emitMutation([story]);
    }
    await sim.flushScheduledWork();
    const elapsedMs = performance.now() - start;

    expect(sim.getDocQueryCount()).toBe(0);
    expect(insertedAds.every((a) => a.styleProps['display'] === 'none')).toBe(true);
    expect(legitNodes.some((l) => l.styleProps['display'] === 'none')).toBe(false);
    expect(elapsedMs).toBeLessThan(1500);
  });
});
