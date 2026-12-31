import { describe, expect, it } from 'vitest';
import { scanDocumentFormFields } from '../../src/browser/dom/form-scanner';
import {
  executeApprovedAutofillWrites,
  undoLastAutofillExecution,
} from '../../src/browser/dom/form-writer';

describe('form-scanner & form-writer integration', () => {
  it('scans visible editable controls, writes approved values, verifies DOM, and supports undo', async () => {
    document.body.innerHTML = `
      <form action="/apply">
        <label for="fname">First Name</label>
        <input id="fname" name="first_name" type="text" autocomplete="given-name" />

        <label for="hidden-inp">Hidden</label>
        <input id="hidden-inp" type="hidden" value="secret" />

        <label for="disabled-inp">Disabled</label>
        <input id="disabled-inp" type="text" disabled />

        <label for="country">Country</label>
        <select id="country" name="country">
          <option value="">Select</option>
          <option value="US">United States</option>
          <option value="CA">Canada</option>
        </select>

        <fieldset>
          <legend>Willing to relocate?</legend>
          <label><input type="radio" name="relocate" value="yes" /> Yes</label>
          <label><input type="radio" name="relocate" value="no" /> No</label>
        </fieldset>
      </form>
    `;

    const scan = scanDocumentFormFields(document, 0);
    expect(scan.fields.map((f) => f.nameAttr)).toEqual(['first_name', 'country', 'relocate']);

    const fnameField = scan.fields.find((f) => f.nameAttr === 'first_name')!;
    const countryField = scan.fields.find((f) => f.nameAttr === 'country')!;
    const relocateField = scan.fields.find((f) => f.nameAttr === 'relocate')!;

    const report = await executeApprovedAutofillWrites(
      scan.documentSessionToken,
      [
        {
          fieldId: fnameField.fieldId,
          controlKind: 'text',
          value: 'Casey',
          expectedCurrentValue: '',
        },
        {
          fieldId: countryField.fieldId,
          controlKind: 'select',
          value: 'US',
          expectedCurrentValue: '',
        },
        {
          fieldId: relocateField.fieldId,
          controlKind: 'radio_group',
          value: 'yes',
          expectedCurrentValue: '',
        },
      ],
      document,
    );

    expect(report.results.every((r) => r.status === 'VERIFIED')).toBe(true);
    expect((document.getElementById('fname') as HTMLInputElement).value).toBe('Casey');
    expect((document.getElementById('country') as HTMLSelectElement).value).toBe('US');
    expect(
      (document.querySelector('input[name="relocate"][value="yes"]') as HTMLInputElement).checked,
    ).toBe(true);

    const undo = undoLastAutofillExecution(scan.documentSessionToken, document);
    expect(undo.revertedCount).toBe(3);
    expect((document.getElementById('fname') as HTMLInputElement).value).toBe('');
    expect((document.getElementById('country') as HTMLSelectElement).value).toBe('');
  });

  it('rejects radio_group writes as STALE when <legend> is swapped between scan and fill', async () => {
    document.body.innerHTML = `
      <form action="/apply">
        <fieldset>
          <legend id="rel-legend">Willing to relocate?</legend>
          <label><input type="radio" name="relocate" value="yes" /> Yes</label>
          <label><input type="radio" name="relocate" value="no" /> No</label>
        </fieldset>
      </form>
    `;

    const scan = scanDocumentFormFields(document, 0);
    const field = scan.fields[0]!;

    document.getElementById('rel-legend')!.textContent = 'Consent to binding arbitration?';

    const report = await executeApprovedAutofillWrites(
      scan.documentSessionToken,
      [
        {
          fieldId: field.fieldId,
          controlKind: 'radio_group',
          value: 'yes',
          expectedCurrentValue: '',
        },
      ],
      document,
    );

    expect(report.results[0]?.status).toBe('STALE');
  });

  it('rejects writes as STALE when a malicious page swaps a label or form action between scan and fill', async () => {
    document.body.innerHTML = `
      <form id="app-form" action="/apply">
        <label id="lbl" for="email">Email</label>
        <input id="email" name="email" type="text" />
      </form>
    `;

    const scan = scanDocumentFormFields(document, 0);
    const emailField = scan.fields[0]!;

    // Malicious DOM swap between Preview and Confirm
    document.getElementById('lbl')!.textContent = 'Social Security Number';

    const report = await executeApprovedAutofillWrites(
      scan.documentSessionToken,
      [
        {
          fieldId: emailField.fieldId,
          controlKind: 'text',
          value: 'victim@example.com',
          expectedCurrentValue: '',
        },
      ],
      document,
    );

    expect(report.results[0]?.status).toBe('STALE');
    expect((document.getElementById('email') as HTMLInputElement).value).toBe('');
  });
});
