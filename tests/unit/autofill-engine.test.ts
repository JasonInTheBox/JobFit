import { describe, expect, it } from 'vitest';
import { buildAutofillPlan } from '../../src/domain/autofill/planner';
import { checkAutofillFieldSafety } from '../../src/domain/autofill/safety';
import type { ScannedFieldMetadata } from '../../src/domain/autofill/types';
import {
  createEmptyJobPreferences,
  createEmptyMasterProfile,
} from '../../src/domain/profile/schemas';

function makeField(overrides: Partial<ScannedFieldMetadata>): ScannedFieldMetadata {
  return {
    fieldId: 'fld_1',
    frameId: 0,
    frameOrigin: 'https://careers.example.com',
    controlKind: 'text',
    tagName: 'INPUT',
    inputType: 'text',
    nameAttr: '',
    idAttr: '',
    automationId: '',
    acceptAttr: '',
    autocompleteAttr: '',
    labelText: '',
    placeholder: '',
    ariaLabel: '',
    surroundingText: '',
    sectionHeading: '',
    sectionKind: 'general',
    sectionIndex: 0,
    inShadowDom: false,
    options: [],
    required: false,
    currentValue: '',
    formActionOrigin: 'https://careers.example.com',
    ...overrides,
  };
}

describe('autofill safety denylist & planner', () => {
  it('unconditionally blocks passwords, SSN, EEO, consent checkboxes, and e-signatures', () => {
    expect(checkAutofillFieldSafety(makeField({ inputType: 'password' })).blocked).toBe(true);
    expect(
      checkAutofillFieldSafety(makeField({ labelText: 'Social Security Number (SSN)' })).blocked,
    ).toBe(true);
    expect(
      checkAutofillFieldSafety(
        makeField({ labelText: 'Voluntary Self-Identification of Veteran Status' }),
      ).blocked,
    ).toBe(true);
    expect(
      checkAutofillFieldSafety(
        makeField({
          controlKind: 'checkbox',
          inputType: 'checkbox',
          labelText: 'I agree to the terms',
        }),
      ).blocked,
    ).toBe(true);
    expect(
      checkAutofillFieldSafety(
        makeField({ labelText: 'Type your full name to sign electronically' }),
      ).blocked,
    ).toBe(true);
  });

  it('plans safe values, preserves existing values, requires confirmation on consequential fields, and matches custom answers', () => {
    const profile = createEmptyMasterProfile('2026-12-25T00:00:00.000Z');
    profile.identity.firstName = 'Morgan';
    profile.identity.lastName = 'Lee';
    profile.contact.email = 'morgan@example.com';

    const prefs = createEmptyJobPreferences('2026-12-25T00:00:00.000Z');
    prefs.compensation = { currency: 'USD', period: 'annual', minimum: 110000, preferred: 130000 };

    const fields: ScannedFieldMetadata[] = [
      makeField({ fieldId: 'f1', autocompleteAttr: 'given-name', labelText: 'First Name' }),
      makeField({
        fieldId: 'f2',
        autocompleteAttr: 'email',
        labelText: 'Email',
        currentValue: 'already-filled@example.com',
      }),
      makeField({ fieldId: 'f3', labelText: 'Desired Salary Expectation' }),
      makeField({ fieldId: 'f4', labelText: 'What is your notice period?' }),
      makeField({ fieldId: 'f5', labelText: 'Social Security Number' }),
    ];

    const plan = buildAutofillPlan({
      fields,
      masterProfile: profile,
      preferences: prefs,
      customAnswers: [
        {
          schemaVersion: 1,
          id: 'ans_1',
          canonicalQuestion: 'What is your notice period?',
          questionAliases: [],
          category: 'availability',
          answerText: 'Two weeks notice.',
          requiresConfirmation: true,
          updatedAt: '2026-12-25T00:00:00.000Z',
        },
      ],
      learnedMappings: [],
    });

    const f1 = plan.find((p) => p.fieldId === 'f1')!;
    const f2 = plan.find((p) => p.fieldId === 'f2')!;
    const f3 = plan.find((p) => p.fieldId === 'f3')!;
    const f4 = plan.find((p) => p.fieldId === 'f4')!;
    const f5 = plan.find((p) => p.fieldId === 'f5')!;

    expect(f1.approved).toBe(true);
    expect(f1.proposedValue).toBe('Morgan');

    expect(f2.skipReason).toBe('EXISTING_VALUE');
    expect(f2.approved).toBe(false);

    expect(f3.requiresConfirmation).toBe(true);
    expect(f3.approved).toBe(false);
    expect(f3.proposedValue).toBe('130000');

    expect(f4.targetKind).toBe('custom_answer');
    expect(f4.proposedValue).toBe('Two weeks notice.');
    expect(f4.approved).toBe(false);

    expect(f5.targetKind).toBe('blocked');
    expect(f5.approved).toBe(false);
  });

  it('classifies and plans new profile & preference fields while keeping sensitive fields review-required', () => {
    const profile = createEmptyMasterProfile('2026-12-30T00:00:00.000Z');
    profile.identity.pronouns = 'they/them';
    profile.contact.phoneCountryCode = '+1';
    profile.contact.phoneDeviceType = 'mobile';
    profile.contact.phone = '555-014-9900';

    const prefs = createEmptyJobPreferences('2026-12-30T00:00:00.000Z');
    prefs.noticePeriod = '2_weeks';
    prefs.securityClearance = { level: 'secret', status: 'active' };
    prefs.defaultReferralSource = 'LinkedIn';
    prefs.previouslyEmployedDefault = 'no';
    prefs.meetsMinimumAge = 'yes';
    prefs.workAuthorization = [
      {
        countryCode: 'US',
        authorized: true,
        requiresSponsorship: false,
        visaOrStatusType: 'US Citizen',
        exportControlEligible: 'yes',
      },
    ];

    const fields = [
      makeField({
        fieldId: 'p_code',
        labelText: 'Country Phone Code',
        controlKind: 'select',
        options: [
          { value: 'US_1', label: 'United States (+1)' },
          { value: 'UK_44', label: 'United Kingdom (+44)' },
        ],
      }),
      makeField({
        fieldId: 'p_type',
        labelText: 'Phone Device Type',
        controlKind: 'select',
        options: [
          { value: 'mob', label: 'Mobile' },
          { value: 'home', label: 'Home' },
        ],
      }),
      makeField({ fieldId: 'pronouns', labelText: 'Preferred Pronouns' }),
      makeField({
        fieldId: 'clearance',
        labelText: 'Security Clearance Level',
        controlKind: 'select',
        options: [
          { value: 'none', label: 'None' },
          { value: 'secret', label: 'Secret' },
          { value: 'ts', label: 'Top Secret' },
        ],
      }),
      makeField({
        fieldId: 'notice',
        labelText: 'Notice Period',
        controlKind: 'select',
        options: [
          { value: 'imm', label: 'Immediately' },
          { value: '2w', label: 'Two weeks' },
        ],
      }),
      makeField({ fieldId: 'source', labelText: 'How did you hear about us?' }),
      makeField({
        fieldId: 'prev_emp',
        labelText: 'Have you previously worked for Acme before?',
        controlKind: 'radio_group',
        options: [
          { value: 'yes', label: 'Yes' },
          { value: 'no', label: 'No' },
        ],
      }),
      makeField({
        fieldId: 'age18',
        labelText: 'Are you at least 18 years of age?',
        controlKind: 'radio_group',
        options: [
          { value: 'y', label: 'Yes' },
          { value: 'n', label: 'No' },
        ],
      }),
      makeField({
        fieldId: 'itar',
        labelText: 'Are you a U.S. Person as defined under ITAR?',
        controlKind: 'radio_group',
        options: [
          { value: 'y', label: 'Yes' },
          { value: 'n', label: 'No' },
        ],
      }),
      makeField({ fieldId: 'visa', labelText: 'Work Authorization Status' }),
    ];

    const plan = buildAutofillPlan({
      fields,
      masterProfile: profile,
      preferences: prefs,
      customAnswers: [],
      learnedMappings: [],
    });

    const byId = (id: string) => plan.find((p) => p.fieldId === id)!;

    expect(byId('p_code').targetKey).toBe('contact.phoneCountryCode');
    expect(byId('p_code').proposedValue).toBe('US_1');
    expect(byId('p_type').targetKey).toBe('contact.phoneDeviceType');
    expect(byId('p_type').proposedValue).toBe('mob');

    // Sensitive & optional fields MUST stay unchecked for explicit review
    for (const id of [
      'pronouns',
      'clearance',
      'notice',
      'source',
      'prev_emp',
      'age18',
      'itar',
      'visa',
    ]) {
      expect(byId(id).requiresConfirmation).toBe(true);
      expect(byId(id).approved).toBe(false);
    }

    expect(byId('pronouns').proposedValue).toBe('they/them');
    expect(byId('clearance').proposedValue).toBe('secret');
    expect(byId('notice').proposedValue).toBe('2w');
    expect(byId('source').proposedValue).toBe('LinkedIn');
    expect(byId('prev_emp').proposedValue).toBe('no');
    expect(byId('age18').proposedValue).toBe('y');
    expect(byId('itar').proposedValue).toBe('y');
    expect(byId('visa').proposedValue).toBe('US Citizen');
  });

  it('prevents clearance inflation, numeric phone-code collisions, notice substring bugs, and alias collisions (Review H1/H2/H3/L8)', () => {
    const profile = createEmptyMasterProfile('2026-12-30T00:00:00.000Z');
    profile.identity.firstName = 'Jordan';
    profile.identity.lastName = 'Lee';
    profile.contact.stateOrProvince = 'WA';
    profile.contact.country = 'United States';
    profile.contact.phoneCountryCode = '+1';

    const prefs = createEmptyJobPreferences('2026-12-30T00:00:00.000Z');
    prefs.securityClearance = { level: 'secret', status: 'active' };
    prefs.noticePeriod = '2_weeks';
    prefs.compensation = { currency: 'USD', period: 'annual', preferred: 140000 };
    prefs.workAuthorization = [{ countryCode: 'US', authorized: true }];
    prefs.defaultReferrerName = 'Sam Patel';

    const fields = [
      // H1: descending clearance dropdown must NOT inflate Secret -> Top Secret
      makeField({
        fieldId: 'cl_desc',
        labelText: 'Security Clearance Level',
        controlKind: 'select',
        options: [
          { value: 'ts', label: 'Top Secret' },
          { value: 'sec', label: 'Secret' },
          { value: 'none', label: 'None' },
        ],
      }),
      // H1: dropdown without Secret must leave unfilled rather than inflating to Top Secret
      makeField({
        fieldId: 'cl_ts_only',
        labelText: 'Security Clearance Level',
        controlKind: 'select',
        options: [
          { value: 'ts', label: 'Top Secret' },
          { value: 'tssci', label: 'TS/SCI' },
        ],
      }),
      // H2: sequential numeric option value="1" for Afghanistan must NOT match +1; NANP +1 disambiguated via country
      makeField({
        fieldId: 'phone_cc',
        labelText: 'Country Phone Code',
        controlKind: 'select',
        options: [
          { value: '1', label: 'Afghanistan (+93)' },
          { value: '2', label: 'American Samoa (+1)' },
          { value: '3', label: 'United States (+1)' },
        ],
      }),
      // H3: alias ordering collisions
      makeField({ fieldId: 'ref_name', labelText: "Referrer's Full Name" }),
      makeField({ fieldId: 'state_sal', labelText: 'Please state your salary expectations' }),
      makeField({
        fieldId: 'auth_country',
        labelText: 'Are you authorized to work in this country?',
        controlKind: 'radio_group',
        options: [
          { value: 'yes', label: 'Yes' },
          { value: 'no', label: 'No' },
        ],
      }),
      // L8: "2 weeks" must NOT match "12 weeks"
      makeField({
        fieldId: 'notice_12',
        labelText: 'Notice Period',
        controlKind: 'select',
        options: [
          { value: '', label: '-- None --' },
          { value: '12w', label: '12 weeks' },
          { value: '2w', label: '2 weeks' },
        ],
      }),
    ];

    const plan = buildAutofillPlan({
      fields,
      masterProfile: profile,
      preferences: prefs,
      customAnswers: [],
      learnedMappings: [],
    });
    const byId = (id: string) => plan.find((p) => p.fieldId === id)!;

    expect(byId('cl_desc').proposedValue).toBe('sec');
    expect(byId('cl_ts_only').skipReason).toBe('NO_VERIFIED_VALUE');
    expect(byId('phone_cc').proposedValue).toBe('3');
    expect(byId('phone_cc').requiresConfirmation).toBe(true);
    expect(byId('phone_cc').approved).toBe(false);

    expect(byId('ref_name').targetKey).toBe('preferences.referrerName');
    expect(byId('ref_name').proposedValue).toBe('Sam Patel');
    expect(byId('ref_name').approved).toBe(false);

    expect(byId('state_sal').targetKey).toBe('preferences.salaryExpectation');
    expect(byId('state_sal').proposedValue).toBe('140000');
    expect(byId('state_sal').approved).toBe(false);

    expect(byId('auth_country').targetKey).toBe('preferences.workAuthorized');
    expect(byId('auth_country').proposedValue).toBe('yes');
    expect(byId('auth_country').approved).toBe(false);

    expect(byId('notice_12').proposedValue).toBe('2w');
  });
});
