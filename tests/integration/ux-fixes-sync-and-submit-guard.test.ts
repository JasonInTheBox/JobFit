// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  replanFrameAutofillPlans,
  type FrameAutofillPlan,
} from '../../src/application/autofill-service';
import { updateMasterProfile } from '../../src/application/profile-service';
import { scanDocumentFormFields } from '../../src/browser/dom/form-scanner';
import {
  armSubmitConfirmationGuard,
  disarmSubmitConfirmationGuard,
  getSubmitGuardState,
  isLikelyFinalSubmitControl,
} from '../../src/browser/dom/submit-guard';
import { createEmptyMasterProfile } from '../../src/domain/profile/schemas';
import {
  DATA_REVISION_STORAGE_KEY,
  subscribeVaultDataChanged,
  type VaultDataChangeEvent,
} from '../../src/storage/data-sync';
import { deleteJobFitDatabase } from '../../src/storage/idb/database';
import { setupVaultSession } from '../../src/storage/vault-session';

function installChromeStorageMock() {
  const localStore: Record<string, unknown> = {};
  const sessionStore: Record<string, unknown> = {};
  const changeListeners = new Set<
    (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>, area: string) => void
  >();

  const makeArea = (backing: Record<string, unknown>, areaName: 'local' | 'session') => ({
    setAccessLevel: vi.fn(async () => {}),
    get: vi.fn(async (key?: string | string[]) => {
      if (typeof key === 'string') return { [key]: backing[key] };
      if (Array.isArray(key)) {
        return Object.fromEntries(key.map((k) => [k, backing[k]]));
      }
      return { ...backing };
    }),
    set: vi.fn(async (items: Record<string, unknown>) => {
      const changes: Record<string, { oldValue?: unknown; newValue?: unknown }> = {};
      for (const [k, v] of Object.entries(items)) {
        changes[k] = { oldValue: backing[k], newValue: v };
        backing[k] = v;
      }
      for (const listener of changeListeners) {
        listener(changes, areaName);
      }
    }),
    remove: vi.fn(async (keys: string | string[]) => {
      for (const k of Array.isArray(keys) ? keys : [keys]) {
        delete backing[k];
      }
    }),
    clear: vi.fn(async () => {
      for (const k of Object.keys(backing)) delete backing[k];
    }),
  });

  vi.stubGlobal('chrome', {
    storage: {
      local: makeArea(localStore, 'local'),
      session: makeArea(sessionStore, 'session'),
      onChanged: {
        addListener: (
          fn: (
            changes: Record<string, { oldValue?: unknown; newValue?: unknown }>,
            area: string,
          ) => void,
        ) => changeListeners.add(fn),
        removeListener: (
          fn: (
            changes: Record<string, { oldValue?: unknown; newValue?: unknown }>,
            area: string,
          ) => void,
        ) => changeListeners.delete(fn),
      },
    },
    alarms: {
      create: vi.fn(async () => {}),
      clear: vi.fn(async () => true),
    },
    runtime: {
      id: 'jobfit-test-ext',
      sendMessage: vi.fn(async () => undefined),
    },
  });

  return { localStore, sessionStore };
}

describe('Submit confirmation guard, live profile sync, and Side Panel tab persistence', () => {
  afterEach(async () => {
    disarmSubmitConfirmationGuard(document);
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    await deleteJobFitDatabase().catch(() => {});
  });

  it('blocks application submission when user clicks Cancel and allows once when user clicks OK', () => {
    document.body.innerHTML = `
      <form id="app-form">
        <input name="email" value="ada@example.com" />
        <button id="next-btn" type="button">Next</button>
        <button id="save-btn" type="submit">Save &amp; Continue</button>
        <button id="submit-btn" type="submit">Submit Application</button>
      </form>
      <div role="search">
        <form id="search-form">
          <input type="search" />
          <button id="search-submit" type="submit">Search</button>
        </form>
      </div>
    `;

    let submitClickReached = 0;
    let formSubmitted = 0;
    const form = document.getElementById('app-form') as HTMLFormElement;
    const submitBtn = document.getElementById('submit-btn') as HTMLButtonElement;
    const nextBtn = document.getElementById('next-btn') as HTMLButtonElement;
    const saveBtn = document.getElementById('save-btn') as HTMLButtonElement;
    const searchBtn = document.getElementById('search-submit') as HTMLButtonElement;

    submitBtn.addEventListener('click', () => {
      submitClickReached += 1;
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      formSubmitted += 1;
    });

    expect(isLikelyFinalSubmitControl(submitBtn)).toBe(true);
    expect(isLikelyFinalSubmitControl(nextBtn)).toBe(false);
    expect(isLikelyFinalSubmitControl(saveBtn)).toBe(false);
    expect(isLikelyFinalSubmitControl(searchBtn)).toBe(false);

    armSubmitConfirmationGuard(document, { enabled: true, addFilledCount: 5 });
    expect(getSubmitGuardState(document)).toEqual({ armed: true, filledFieldCount: 5 });

    // Non-submit buttons must never trigger confirmation.
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    nextBtn.click();
    saveBtn.click();
    searchBtn.click();
    expect(confirmSpy).not.toHaveBeenCalled();

    // Reset counter after non-final "Save & Continue" form submit, then test final Submit.
    formSubmitted = 0;

    // Clicking Submit Application with Cancel blocks both click propagation and form submit.
    submitBtn.click();
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(confirmSpy.mock.calls[0]?.[0]).toContain('5 field(s)');
    expect(submitClickReached).toBe(0);
    expect(formSubmitted).toBe(0);

    // Clicking Submit Application with OK allows submission and deduplicates the form submit event.
    confirmSpy.mockReturnValue(true);
    submitBtn.click();
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(confirmSpy).toHaveBeenCalledTimes(2);
    expect(submitClickReached).toBe(1);
    expect(formSubmitted).toBeGreaterThanOrEqual(1);

    // Disarming removes all interception cleanly.
    armSubmitConfirmationGuard(document, { enabled: false });
    expect(getSubmitGuardState(document).armed).toBe(false);
    submitBtn.click();
    expect(confirmSpy).toHaveBeenCalledTimes(2);
    expect(submitClickReached).toBe(2);
  });

  it('intercepts final submit buttons inside open Shadow DOM', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `<button id="shadow-submit" type="button">Submit Application</button>`;

    const shadowBtn = shadow.getElementById('shadow-submit') as HTMLButtonElement;
    let clicked = 0;
    shadowBtn.addEventListener('click', () => {
      clicked += 1;
    });

    armSubmitConfirmationGuard(document, { enabled: true, addFilledCount: 2 });
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    shadowBtn.click();
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(clicked).toBe(0);
  });

  it('broadcasts non-PII vault data changes and replans existing autofill previews immediately', async () => {
    const { localStore } = installChromeStorageMock();
    await setupVaultSession('test-passphrase-2026!', { iterations: 100_000 });

    const receivedEvents: VaultDataChangeEvent[] = [];
    const unsub = subscribeVaultDataChanged((ev) => receivedEvents.push(ev));

    const initialProfile = createEmptyMasterProfile();
    initialProfile.identity.firstName = 'Ada';
    initialProfile.identity.lastName = 'Lovelace';
    initialProfile.contact.email = 'old@example.com';
    initialProfile.contact.phone = '555-000-1111';
    const save1 = await updateMasterProfile(initialProfile);
    expect(save1.ok).toBe(true);

    // Ensure non-PII sync signal was written (zero PII leaked into chrome.storage.local).
    const syncRaw = JSON.stringify(localStore[DATA_REVISION_STORAGE_KEY]);
    expect(syncRaw).toContain('master_profile');
    expect(syncRaw).not.toContain('old@example.com');
    expect(syncRaw).not.toContain('Lovelace');
    expect(receivedEvents.some((e) => e.scope === 'master_profile')).toBe(true);

    // Scan an application form and build an existing FrameAutofillPlan.
    document.body.innerHTML = `
      <form>
        <label for="email">Email</label>
        <input id="email" name="email" type="email" />
        <label for="phone">Phone</label>
        <input id="phone" name="phone" type="tel" />
      </form>
    `;
    const scan = scanDocumentFormFields(document, 0);
    const existingPlans: FrameAutofillPlan[] = [
      {
        tabId: 42,
        documentSessionToken: scan.documentSessionToken,
        frameId: 0,
        frameOrigin: scan.frameOrigin,
        pageUrl: scan.pageUrl,
        actions: [],
        scannedFields: scan.fields,
      },
    ];

    const firstPlan = await replanFrameAutofillPlans(existingPlans);
    expect(firstPlan.ok).toBe(true);
    if (!firstPlan.ok) return;
    expect(
      firstPlan.data[0]?.actions.find((a) => a.targetKey === 'contact.email')?.proposedValue,
    ).toBe('old@example.com');

    // Update Master Profile and replan without re-scanning or restarting.
    const updatedProfile = {
      ...initialProfile,
      contact: {
        ...initialProfile.contact,
        email: 'new-ada@example.com',
        phone: '555-999-8888',
      },
    };
    const save2 = await updateMasterProfile(updatedProfile);
    expect(save2.ok).toBe(true);

    const refreshed = await replanFrameAutofillPlans(firstPlan.data);
    expect(refreshed.ok).toBe(true);
    if (!refreshed.ok) return;
    expect(refreshed.data[0]?.documentSessionToken).toBe(scan.documentSessionToken);
    expect(
      refreshed.data[0]?.actions.find((a) => a.targetKey === 'contact.email')?.proposedValue,
    ).toBe('new-ada@example.com');
    expect(
      refreshed.data[0]?.actions.find((a) => a.targetKey === 'contact.phone')?.proposedValue,
    ).toBe('555-999-8888');

    unsub();
  });

  it('keeps both JobFitPanel and AutofillPanel mounted inside tabpanels in Side Panel', () => {
    const src = readFileSync(resolve(process.cwd(), 'entrypoints/sidepanel/App.tsx'), 'utf-8');
    expect(src).toContain('role="tablist"');
    expect(src).toContain('role="tabpanel"');
    expect(src).toContain("hidden={activeTab !== 'job-fit'}");
    expect(src).toContain("hidden={activeTab !== 'autofill'}");
    expect(src).not.toMatch(/activeTab\s*===\s*'job-fit'\s*\?\s*<JobFitPanel/);
  });

  it('delivers remote chrome.storage.onChanged sync events to ALL mounted subscribers in the same view (H1)', async () => {
    installChromeStorageMock();

    const subA: VaultDataChangeEvent[] = [];
    const subB: VaultDataChangeEvent[] = [];
    const unsubA = subscribeVaultDataChanged((ev) => subA.push(ev));
    const unsubB = subscribeVaultDataChanged((ev) => subB.push(ev));

    // Simulate a remote view (Dashboard tab) writing a fresh revision token to chrome.storage.local.
    await chrome.storage.local.set({
      [DATA_REVISION_STORAGE_KEY]: {
        revision: 'remote-rev-from-dashboard-tab',
        scope: 'master_profile',
        updatedAt: new Date().toISOString(),
      },
    });

    expect(subA).toHaveLength(1);
    expect(subB).toHaveLength(1);
    expect(subA[0]?.scope).toBe('master_profile');
    expect(subB[0]?.scope).toBe('master_profile');

    unsubA();
    unsubB();
  });

  it('catches duplicate aria-label submits, compound Save and Submit, external form buttons, and skips standalone search forms (H2)', () => {
    document.body.innerHTML = `
      <form id="external-target-form"><input name="email" /></form>
      <button id="dup-submit" type="button" aria-label="Submit">Submit</button>
      <button id="save-and-submit" type="button">Save and Submit</button>
      <button id="workday-submit" type="button" data-automation-id="bottom-navigation-next-button-submit">Save and Submit</button>
      <button id="ext-form-submit" form="external-target-form">Send</button>
      <form id="plain-search-form"><input type="search" name="q" /></form>
    `;

    expect(isLikelyFinalSubmitControl(document.getElementById('dup-submit')!)).toBe(true);
    expect(isLikelyFinalSubmitControl(document.getElementById('save-and-submit')!)).toBe(true);
    expect(isLikelyFinalSubmitControl(document.getElementById('workday-submit')!)).toBe(true);
    expect(isLikelyFinalSubmitControl(document.getElementById('ext-form-submit')!)).toBe(true);

    armSubmitConfirmationGuard(document, { enabled: true, addFilledCount: 4 });
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);

    // Standalone search form Enter submit must NOT trigger false-positive confirmation.
    const searchForm = document.getElementById('plain-search-form') as HTMLFormElement;
    searchForm.addEventListener('submit', (e) => e.preventDefault());
    searchForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(confirmSpy).not.toHaveBeenCalled();

    // Decrementing on Undo updates filledFieldCount accurately.
    armSubmitConfirmationGuard(document, { enabled: true, subtractFilledCount: 4 });
    expect(getSubmitGuardState(document).filledFieldCount).toBe(0);
    document.getElementById('dup-submit')!.click();
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(confirmSpy.mock.calls[0]?.[0]).not.toContain('4 field(s)');
  });
});
