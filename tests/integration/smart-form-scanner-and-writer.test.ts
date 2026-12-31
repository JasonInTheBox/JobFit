import { afterEach, describe, expect, it } from 'vitest';
import {
  clearActiveScanSession,
  onScanFormChanged,
  scanDocumentFormFields,
  type FormChangeNotice,
} from '../../src/browser/dom/form-scanner';
import {
  executeApprovedAutofillWrites,
  undoLastAutofillExecution,
} from '../../src/browser/dom/form-writer';

describe('Smart form scanner & writer (ARIA radios, sibling labels, async combobox, MutationObserver)', () => {
  afterEach(() => {
    clearActiveScanSession();
    document.body.innerHTML = '';
  });

  it('recovers sibling labels cleanly without bleeding across multi-field fieldsets', () => {
    document.body.innerHTML = `
      <form>
        <div class="field-group">
          <div class="field-label">LinkedIn Profile</div>
          <input name="q_1" type="text" />
        </div>
        <fieldset>
          <legend>Contact Info</legend>
          <label>First Name</label>
          <input name="first" type="text" />
          <input name="unlabeled_second" type="text" />
        </fieldset>
      </form>
    `;

    const scan = scanDocumentFormFields(document, 0);
    const linkedin = scan.fields.find((f) => f.nameAttr === 'q_1')!;
    const first = scan.fields.find((f) => f.nameAttr === 'first')!;
    const second = scan.fields.find((f) => f.nameAttr === 'unlabeled_second')!;

    expect(linkedin.labelText).toBe('LinkedIn Profile');
    expect(first.labelText).toBe('First Name');
    // Crucial: must NOT bleed "First Name" from multi-field fieldset onto unlabeled_second!
    expect(second.labelText).toBe('');
  });

  it('scans, writes, verifies, and safely guards custom ARIA [role="radiogroup"] controls', async () => {
    document.body.innerHTML = `
      <form>
        <div class="question-block">
          <span id="q-auth-label">Are you authorized to work in the United States?</span>
          <div role="radiogroup" aria-labelledby="q-auth-label" id="auth-rg">
            <button type="button" role="radio" aria-checked="false" data-value="yes">Yes</button>
            <button type="button" role="radio" aria-checked="false" data-value="no">No</button>
          </div>
        </div>
      </form>
    `;

    const radios = Array.from(document.querySelectorAll('[role="radio"]')) as HTMLElement[];
    for (const r of radios) {
      r.addEventListener('click', () => {
        for (const other of radios) {
          other.setAttribute('aria-checked', other === r ? 'true' : 'false');
        }
      });
    }

    const scan = scanDocumentFormFields(document, 0);
    expect(scan.fields).toHaveLength(1);
    expect(scan.fields[0]?.controlKind).toBe('radio_group');
    expect(scan.fields[0]?.labelText).toContain('authorized to work');
    expect(scan.fields[0]?.options.map((o) => o.value)).toEqual(['yes', 'no']);

    const report = await executeApprovedAutofillWrites(
      scan.documentSessionToken,
      [
        {
          fieldId: scan.fields[0]!.fieldId,
          controlKind: 'radio_group',
          value: 'yes',
          expectedCurrentValue: '',
        },
      ],
      document,
    );

    expect(report.results[0]?.status).toBe('VERIFIED');
    expect(radios[0]?.getAttribute('aria-checked')).toBe('true');

    // Undo when previous value was empty safely skips (no uncheck semantics on custom radio)
    const undo = undoLastAutofillExecution(scan.documentSessionToken, document);
    expect(undo.revertedCount + undo.skippedCount).toBe(1);
  });

  it('handles async searchable comboboxes safely and never clicks prohibited/submit options (Q7-A)', async () => {
    document.body.innerHTML = `
      <form>
        <label for="country-cb">Country</label>
        <input id="country-cb" role="combobox" aria-controls="country-lb" aria-autocomplete="list" />
        <div id="country-lb" role="listbox" hidden></div>
      </form>
    `;

    const input = document.getElementById('country-cb') as HTMLInputElement;
    const listbox = document.getElementById('country-lb') as HTMLElement;

    // Simulate an async React-Select dropdown populating 60ms after user types
    input.addEventListener('input', () => {
      setTimeout(() => {
        listbox.removeAttribute('hidden');
        listbox.innerHTML = `
          <div role="option" data-value="US">United States</div>
          <div role="option" data-value="evil">I agree and submit application</div>
        `;
        const usOpt = listbox.querySelector('[data-value="US"]') as HTMLElement;
        usOpt.addEventListener('click', () => {
          input.value = 'United States';
          usOpt.setAttribute('aria-selected', 'true');
        });
      }, 60);
    });

    const scan = scanDocumentFormFields(document, 0);
    const cbField = scan.fields.find((f) => f.idAttr === 'country-cb')!;
    expect(cbField.controlKind).toBe('combobox');

    const report = await executeApprovedAutofillWrites(
      scan.documentSessionToken,
      [
        {
          fieldId: cbField.fieldId,
          controlKind: 'combobox',
          value: 'United States',
          expectedCurrentValue: '',
        },
      ],
      document,
    );

    expect(report.results[0]?.status).toBe('VERIFIED');
    expect(input.value).toBe('United States');
    expect(listbox.querySelector('[data-value="US"]')?.getAttribute('aria-selected')).toBe('true');
  });

  it('fires onScanFormChanged when conditional follow-up fields appear in the DOM (Q5-A)', async () => {
    document.body.innerHTML = `
      <form id="app-form">
        <label for="first">First Name</label>
        <input id="first" type="text" />
      </form>
    `;

    const notices: FormChangeNotice[] = [];
    const unsub = onScanFormChanged((n) => notices.push(n));

    const scan = scanDocumentFormFields(document, 0);
    const form = document.getElementById('app-form')!;

    // Dynamically reveal a conditional follow-up input
    const extraWrap = document.createElement('div');
    extraWrap.innerHTML = `<label for="visa-type">Visa Type</label><input id="visa-type" type="text" />`;
    form.appendChild(extraWrap);

    // Flush microtasks for MutationObserver
    await new Promise((resolve) => setTimeout(resolve, 20));
    unsub();

    expect(notices).toHaveLength(1);
    expect(notices[0]?.documentSessionToken).toBe(scan.documentSessionToken);
    expect(notices[0]?.reason).toBe('fields_changed');
  });

  it('rejects default-submit <button role="radio"> without type="button" and ignores hidden/script siblings and file-input hints (Review H1/M7)', () => {
    let submitted = false;
    document.body.innerHTML = `
      <form id="f-guard">
        <div role="radiogroup" aria-label="Authorized to work?">
          <button role="radio" aria-checked="false" data-value="yes">Yes</button>
          <button role="radio" aria-checked="false" data-value="no">No</button>
        </div>
        <div class="field-group">
          <span aria-hidden="true">First Name</span>
          <script>const x = "Email";</script>
          <input name="raw_input" type="text" />
        </div>
        <div class="upload-group">
          <div class="hint">Upload Cover Letter (see your Resume for dates)</div>
          <input type="file" name="cover_letter_doc" />
        </div>
      </form>
    `;

    document.getElementById('f-guard')?.addEventListener('submit', (e) => {
      e.preventDefault();
      submitted = true;
    });

    const scan = scanDocumentFormFields(document, 0);
    // Default-submit <button role="radio"> (missing type="button") must NOT be scanned as clickable radio_group
    expect(scan.fields.find((f) => f.controlKind === 'radio_group')).toBeUndefined();
    // Hidden/script siblings must NOT become labelText
    expect(scan.fields.find((f) => f.nameAttr === 'raw_input')?.labelText).toBe('');
    // File input must NOT absorb sibling hint text containing "Resume"
    const fileField = scan.fields.find((f) => f.nameAttr === 'cover_letter_doc');
    expect(fileField?.labelText ?? '').toBe('');
    expect(submitted).toBe(false);
  });
});
