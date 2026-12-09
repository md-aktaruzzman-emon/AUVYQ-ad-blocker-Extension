# AUVYQ Phase C — Cosmetic Filtering Performance Report

**Date:** 2026-12-09  
**Modified File:** `extension/content/cosmetic-injector.js`

---

## 1. Bottleneck Diagnosed (Confirmed in TDD RED Phase)

Prior to optimization:
1. Every `MutationObserver` callback batch directly called `reportIfChanged(activeSelectors)` -> `countHidden(selectors)`, looping over up to `100` individual CSS selectors and invoking `document.querySelectorAll(selector)` **100 synchronous times across the entire DOM** whenever 1.5s elapsed (and **100 synchronous calls** at initial load).
2. `queueCandidate(added[j])` only checked top-level `el.matches(sel)` inside `flushPendingCollapses()`, potentially missing nested ad nodes inside dynamically inserted wrapper containers (`<section><div class="ad-banner">...</div></section>`).

---

## 2. Implemented Optimizations

- **Pre-Validated Combined Selector Chunking (`compileSelectorGroups`):** Validates selectors once (`probe.matches(sel)`), strips invalid/procedural rules upfront, and compiles active selectors into bounded comma-joined chunks of `25` (`SELECTOR_GROUP_SIZE = 25`), reducing `100` separate queries to **6 combined chunks** on initial boot.
- **Lazy Idle Boot Scan + Zero Whole-Document Mutation Scans:** Initial counting runs off the critical render path via `requestIdleCallback` (`runInitialDocumentCount`, `600ms` timeout). During `MutationObserver` activity, **`document.querySelectorAll` is invoked 0 times**.
- **Deduplicated Subtree-Scoped Collapsing:** `queueCandidate` ignores our own injected `<style>` elements (`builtinStyle`, `packStyle`), skips `IGNORABLE_TAGS`, skips subtrees whose ancestor is already queued (`hasQueuedAncestor`), and drains bounded batches (`32` subtrees) in `requestAnimationFrame`. `scanSubtreeWithGroups` matches against only the newly inserted element root and descendants (`root.matches` / `root.querySelectorAll`), counting unseen hits once in `countedHiddenNodes` (`WeakSet`) and debouncing `REPORT_COSMETIC` to once every `1500ms`.
- **Clean Lifecycle Teardown (`teardownCosmeticRuntime`):** Un-shadowed `mainObserver` and `tamperObserver` disconnect cleanly on both `enabled: false` (`removeStyles()`) and `pagehide`, clearing timers and queues cleanly.
