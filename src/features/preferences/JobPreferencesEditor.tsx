import { useState, type FormEvent } from 'react';
import { InfoHint } from '../../components/InfoHint';
import { TokenInput } from '../../components/TokenInput';
import {
  NOTICE_PERIOD_LABELS,
  SECURITY_CLEARANCE_LEVEL_LABELS,
  SECURITY_CLEARANCE_STATUS_LABELS,
  type JobPreferences,
  type NoticePeriod,
  type SecurityClearanceLevel,
  type SecurityClearanceStatus,
  type SeniorityLevel,
  type ShiftAvailability,
} from '../../domain/profile/schemas';

interface JobPreferencesEditorProps {
  initialPreferences: JobPreferences;
  onSave: (
    prefs: JobPreferences,
  ) => Promise<{ ok: true; data: JobPreferences } | { ok: false; error: string }>;
}

const TITLE_SUGGESTIONS = [
  'Software Engineer',
  'Frontend Engineer',
  'Backend Engineer',
  'Full-Stack Engineer',
  'Product Manager',
  'Data Analyst',
  'Data Scientist',
  'UX Designer',
  'Product Designer',
  'DevOps Engineer',
  'Registered Nurse',
  'Nurse Practitioner',
  'Financial Analyst',
  'Accountant',
  'Operations Manager',
  'Supply Chain Manager',
  'Project Manager',
  'Account Executive',
  'Customer Success Manager',
  'Marketing Manager',
];

const INDUSTRY_SUGGESTIONS = [
  'Technology',
  'Software & SaaS',
  'Healthcare',
  'Biotech & Pharma',
  'Financial Services',
  'Fintech',
  'Education',
  'Climate & Energy',
  'Consulting',
  'Manufacturing',
  'Logistics & Supply Chain',
  'Retail & E-Commerce',
  'Media & Entertainment',
  'Government & Nonprofit',
];

const LOCATION_SUGGESTIONS = [
  'Remote',
  'Remote (US)',
  'Remote (EU)',
  'New York, NY',
  'San Francisco, CA',
  'Seattle, WA',
  'Austin, TX',
  'Boston, MA',
  'Chicago, IL',
  'Los Angeles, CA',
  'Toronto, ON',
  'Vancouver, BC',
  'London, UK',
  'Berlin, Germany',
  'Amsterdam, Netherlands',
  'Singapore',
  'Sydney, Australia',
  'Tokyo, Japan',
];

const CURRENCY_OPTIONS: ReadonlyArray<{ code: string; symbol: string; label: string }> = [
  { code: 'USD', symbol: '$', label: 'USD — US Dollar ($)' },
  { code: 'EUR', symbol: '€', label: 'EUR — Euro (€)' },
  { code: 'GBP', symbol: '£', label: 'GBP — British Pound (£)' },
  { code: 'CAD', symbol: 'C$', label: 'CAD — Canadian Dollar (C$)' },
  { code: 'AUD', symbol: 'A$', label: 'AUD — Australian Dollar (A$)' },
  { code: 'CHF', symbol: 'CHF', label: 'CHF — Swiss Franc' },
  { code: 'JPY', symbol: '¥', label: 'JPY — Japanese Yen (¥)' },
  { code: 'INR', symbol: '₹', label: 'INR — Indian Rupee (₹)' },
  { code: 'SGD', symbol: 'S$', label: 'SGD — Singapore Dollar (S$)' },
  { code: 'CNY', symbol: '¥', label: 'CNY — Chinese Yuan (¥)' },
  { code: 'KRW', symbol: '₩', label: 'KRW — South Korean Won (₩)' },
  { code: 'SEK', symbol: 'kr', label: 'SEK — Swedish Krona (kr)' },
  { code: 'BRL', symbol: 'R$', label: 'BRL — Brazilian Real (R$)' },
  { code: 'MXN', symbol: 'MX$', label: 'MXN — Mexican Peso (MX$)' },
];

const KNOWN_CURRENCY_CODES = new Set(CURRENCY_OPTIONS.map((c) => c.code));

const SENIORITY_PILLS: ReadonlyArray<{ value: SeniorityLevel; label: string }> = [
  { value: 'intern', label: 'Intern' },
  { value: 'entry', label: 'Entry' },
  { value: 'mid', label: 'Mid' },
  { value: 'senior', label: 'Senior' },
  { value: 'lead', label: 'Lead / Staff' },
  { value: 'manager', label: 'Manager' },
  { value: 'director', label: 'Director' },
  { value: 'executive', label: 'Executive' },
];

const EMPLOYMENT_OPTIONS: Array<{
  value: JobPreferences['employmentTypes'][number];
  label: string;
}> = [
  { value: 'full_time', label: 'Full-time' },
  { value: 'part_time', label: 'Part-time' },
  { value: 'contract', label: 'Contract' },
  { value: 'internship', label: 'Internship' },
];

const ARRANGEMENT_OPTIONS: Array<{
  value: JobPreferences['workArrangements'][number];
  label: string;
}> = [
  { value: 'remote', label: 'Remote' },
  { value: 'hybrid', label: 'Hybrid' },
  { value: 'onsite', label: 'Onsite' },
];

const SHIFT_OPTIONS: ReadonlyArray<{ value: ShiftAvailability; label: string }> = [
  { value: 'day', label: 'Day' },
  { value: 'evening', label: 'Evening' },
  { value: 'night', label: 'Night' },
  { value: 'weekends', label: 'Weekends' },
  { value: 'flexible', label: 'Flexible' },
];

const REFERRAL_SOURCE_SUGGESTIONS = [
  'LinkedIn',
  'Company Careers Page',
  'Indeed',
  'Glassdoor',
  'Job Board',
  'Employee Referral',
  'University / Campus Recruiting',
  'Recruiter Outreach',
];

const SLIDER_MAX_CAP = 15; // 15 represents "15+ years" (open-ended ceiling)

function toggleInArray<T>(list: readonly T[], value: T): T[] {
  return list.includes(value) ? list.filter((x) => x !== value) : [...list, value];
}

export function JobPreferencesEditor({ initialPreferences, onSave }: JobPreferencesEditorProps) {
  const [prefs, setPrefs] = useState<JobPreferences>(initialPreferences);
  const [customCurrencyMode, setCustomCurrencyMode] = useState(() => {
    const code = initialPreferences.compensation?.currency ?? 'USD';
    return !KNOWN_CURRENCY_CODES.has(code.toUpperCase());
  });
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(
    null,
  );

  const yearsEnabled = prefs.targetExperienceYears !== undefined;
  const minYears = prefs.targetExperienceYears?.min ?? 0;
  const maxYearsSlider =
    prefs.targetExperienceYears?.max === null
      ? SLIDER_MAX_CAP
      : Math.min(SLIDER_MAX_CAP, prefs.targetExperienceYears?.max ?? 3);

  const currentCurrency = (prefs.compensation?.currency ?? 'USD').toUpperCase();
  const currencyMeta = CURRENCY_OPTIONS.find((c) => c.code === currentCurrency);
  const currencySymbol = currencyMeta?.symbol ?? (currentCurrency || '$');

  const handleSubmit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setSaving(true);
    setStatusMessage(null);

    const hasCompAmount =
      prefs.compensation !== undefined &&
      (prefs.compensation.minimum !== undefined || prefs.compensation.preferred !== undefined);

    const draft: JobPreferences = {
      ...prefs,
      compensation: hasCompAmount
        ? {
            ...prefs.compensation!,
            currency: (prefs.compensation!.currency || 'USD').trim().toUpperCase(),
          }
        : undefined,
    };

    const res = await onSave(draft);
    setSaving(false);
    if (res.ok) {
      setPrefs(res.data);
      setStatusMessage({ kind: 'ok', text: 'Job Preferences saved and encrypted locally.' });
    } else {
      setStatusMessage({ kind: 'error', text: res.error });
    }
  };

  const addWorkAuth = (): void => {
    setPrefs((p) => ({
      ...p,
      workAuthorization: [
        ...p.workAuthorization,
        { countryCode: 'US', authorized: true, requiresSponsorship: false },
      ],
    }));
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-1.5">
            <h2 className="text-lg font-semibold tracking-tight">Job Preferences</h2>
            <InfoHint label="About Job Preferences">
              Used for Preference Fit and Eligibility checks. Leaving any field blank incurs zero
              penalty—missing info in a posting is reported honestly as unknown.
            </InfoHint>
          </div>
          <p className="jf-muted mt-0.5 text-sm">
            Tailor role, location, experience window, and compensation targets.
          </p>
        </div>
        <button
          type="submit"
          disabled={saving}
          className="jf-btn-primary shrink-0 px-4 py-2 text-sm"
        >
          {saving ? 'Saving...' : 'Save Preferences'}
        </button>
      </div>

      {statusMessage && (
        <div
          role={statusMessage.kind === 'error' ? 'alert' : 'status'}
          className={`rounded-xl px-3.5 py-2.5 text-xs ${
            statusMessage.kind === 'ok'
              ? 'bg-emerald-500/12 text-emerald-800 dark:text-emerald-300'
              : 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
          }`}
        >
          {statusMessage.text}
        </div>
      )}

      {/* Role, Industry & Location Auto-Growing Capsule Inputs (Q3) */}
      <section className="jf-group-padded flex flex-col gap-4">
        <div>
          <label htmlFor="pref-titles" className="mb-1.5 block text-xs font-semibold">
            Target Job Titles
          </label>
          <TokenInput
            id="pref-titles"
            ariaLabel="Target Job Titles"
            placeholder="Start typing a job title (e.g. Software Engineer)..."
            values={prefs.targetTitles}
            suggestions={TITLE_SUGGESTIONS}
            onChange={(next) => setPrefs((p) => ({ ...p, targetTitles: next }))}
          />
        </div>

        <div>
          <label htmlFor="pref-industries" className="mb-1.5 block text-xs font-semibold">
            Target Industries
          </label>
          <TokenInput
            id="pref-industries"
            ariaLabel="Target Industries"
            placeholder="Start typing an industry (e.g. Healthcare, Technology)..."
            values={prefs.targetIndustries}
            suggestions={INDUSTRY_SUGGESTIONS}
            onChange={(next) => setPrefs((p) => ({ ...p, targetIndustries: next }))}
          />
        </div>

        <div>
          <label htmlFor="pref-locations" className="mb-1.5 block text-xs font-semibold">
            Preferred Locations
          </label>
          <TokenInput
            id="pref-locations"
            ariaLabel="Preferred Locations"
            placeholder="Start typing a city or Remote..."
            values={prefs.preferredLocations}
            suggestions={LOCATION_SUGGESTIONS}
            onChange={(next) => setPrefs((p) => ({ ...p, preferredLocations: next }))}
          />
        </div>
      </section>

      {/* Years-of-Experience Range Slider + Compact Seniority Pills (Q4 & Q8=A) */}
      <section className="jf-group-padded flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <h3 className="text-sm font-semibold">Experience Window</h3>
            <InfoHint label="How experience range scoring works">
              Matches job postings that ask for a specific number of years. Inside your exact window
              = Match; within ±1 year = Partial; further = Mismatch. Setting Max to 15+ allows any
              upper experience level.
            </InfoHint>
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
            <input
              type="checkbox"
              checked={yearsEnabled}
              onChange={(e) =>
                setPrefs((p) => ({
                  ...p,
                  targetExperienceYears: e.target.checked ? { min: 0, max: 3 } : undefined,
                }))
              }
            />
            <span>Filter by required years</span>
          </label>
        </div>

        {yearsEnabled ? (
          <div className="flex flex-col gap-3 rounded-xl bg-[var(--jf-surface-subtle)]/70 p-3.5">
            <div className="flex items-center justify-between text-xs">
              <span className="jf-muted">Target job requirement window</span>
              <span className="rounded-full bg-[var(--jf-accent-soft)] px-2.5 py-0.5 font-semibold tabular-nums text-[var(--jf-accent-text)]">
                {maxYearsSlider >= SLIDER_MAX_CAP
                  ? `${minYears}+ years`
                  : minYears === maxYearsSlider
                    ? `${minYears} ${minYears === 1 ? 'year' : 'years'}`
                    : `${minYears}–${maxYearsSlider} years`}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-xs">
                <span className="flex justify-between font-medium">
                  <span>Minimum</span>
                  <span className="tabular-nums">{minYears} yrs</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={SLIDER_MAX_CAP}
                  step={1}
                  value={minYears}
                  onChange={(e) => {
                    const nextMin = Number(e.target.value);
                    const nextMax = maxYearsSlider < nextMin ? nextMin : maxYearsSlider;
                    setPrefs((p) => ({
                      ...p,
                      targetExperienceYears: {
                        min: nextMin,
                        max: nextMax >= SLIDER_MAX_CAP ? null : nextMax,
                      },
                    }));
                  }}
                  className="jf-range w-full"
                />
              </label>

              <label className="flex flex-col gap-1 text-xs">
                <span className="flex justify-between font-medium">
                  <span>Maximum</span>
                  <span className="tabular-nums">
                    {maxYearsSlider >= SLIDER_MAX_CAP ? '15+ yrs' : `${maxYearsSlider} yrs`}
                  </span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={SLIDER_MAX_CAP}
                  step={1}
                  value={maxYearsSlider}
                  onChange={(e) => {
                    const nextMax = Number(e.target.value);
                    const nextMin = minYears > nextMax ? nextMax : minYears;
                    setPrefs((p) => ({
                      ...p,
                      targetExperienceYears: {
                        min: nextMin,
                        max: nextMax >= SLIDER_MAX_CAP ? null : nextMax,
                      },
                    }));
                  }}
                  className="jf-range w-full"
                />
              </label>
            </div>
          </div>
        ) : (
          <p className="jf-muted text-xs">
            Any years-of-experience requirement (no filter applied).
          </p>
        )}

        {/* Compact Seniority Pills */}
        <div className="border-t jf-divider pt-3">
          <div className="mb-2 flex items-center gap-1.5">
            <span className="text-xs font-semibold">Seniority Levels (optional)</span>
            <InfoHint label="About Seniority Levels">
              Matches job titles that state a level (e.g., Intern, Entry, Senior, Staff) even when
              the posting omits a specific number of years.
            </InfoHint>
          </div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Seniority levels">
            {SENIORITY_PILLS.map((opt) => {
              const active = prefs.seniorityLevels.includes(opt.value);
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    setPrefs((p) => ({
                      ...p,
                      seniorityLevels: toggleInArray(p.seniorityLevels, opt.value),
                    }))
                  }
                  className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                    active
                      ? 'bg-[var(--jf-accent)] text-[var(--jf-accent-fg)]'
                      : 'bg-[var(--jf-surface-subtle)] text-[var(--jf-fg-muted)] hover:text-[var(--jf-fg)]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Employment Type & Work Arrangement */}
      <section className="jf-group-padded grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <div className="mb-2 text-xs font-semibold">Employment Type</div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Employment types">
            {EMPLOYMENT_OPTIONS.map((opt) => {
              const active = prefs.employmentTypes.includes(opt.value);
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    setPrefs((p) => ({
                      ...p,
                      employmentTypes: toggleInArray(p.employmentTypes, opt.value),
                    }))
                  }
                  className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                    active
                      ? 'bg-[var(--jf-accent)] text-[var(--jf-accent-fg)]'
                      : 'bg-[var(--jf-surface-subtle)] text-[var(--jf-fg-muted)] hover:text-[var(--jf-fg)]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <div className="mb-2 text-xs font-semibold">Work Arrangement</div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Work arrangements">
            {ARRANGEMENT_OPTIONS.map((opt) => {
              const active = prefs.workArrangements.includes(opt.value);
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    setPrefs((p) => ({
                      ...p,
                      workArrangements: toggleInArray(p.workArrangements, opt.value),
                    }))
                  }
                  className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                    active
                      ? 'bg-[var(--jf-accent)] text-[var(--jf-accent-fg)]'
                      : 'bg-[var(--jf-surface-subtle)] text-[var(--jf-fg-muted)] hover:text-[var(--jf-fg)]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Multi-Currency Compensation (Q5) */}
      <section className="jf-group-padded flex flex-col gap-3">
        <div className="flex items-center gap-1.5">
          <h3 className="text-sm font-semibold">Compensation Target</h3>
          <InfoHint label="Multi-currency compensation">
            Supports any ISO-3 currency. Postings listed in a different currency are reported
            honestly as unknown rather than mismatched.
          </InfoHint>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label htmlFor="comp-currency-select" className="mb-1 block text-xs font-medium">
              Currency
            </label>
            <select
              id="comp-currency-select"
              className="jf-input text-xs"
              value={customCurrencyMode ? '__OTHER__' : currentCurrency}
              onChange={(e) => {
                if (e.target.value === '__OTHER__') {
                  setCustomCurrencyMode(true);
                  return;
                }
                setCustomCurrencyMode(false);
                setPrefs((p) => ({
                  ...p,
                  compensation: {
                    currency: e.target.value,
                    period: p.compensation?.period ?? 'annual',
                    minimum: p.compensation?.minimum,
                    preferred: p.compensation?.preferred,
                  },
                }));
              }}
            >
              {CURRENCY_OPTIONS.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
              <option value="__OTHER__">Other (ISO-3 code)...</option>
            </select>

            {customCurrencyMode && (
              <input
                id="comp-currency"
                aria-label="Custom ISO-3 currency code"
                maxLength={3}
                placeholder="e.g. NZD"
                className="jf-input mt-1.5 text-xs uppercase"
                value={prefs.compensation?.currency ?? ''}
                onChange={(e) =>
                  setPrefs((p) => ({
                    ...p,
                    compensation: {
                      currency: e.target.value.toUpperCase(),
                      period: p.compensation?.period ?? 'annual',
                      minimum: p.compensation?.minimum,
                      preferred: p.compensation?.preferred,
                    },
                  }))
                }
              />
            )}
          </div>

          <div>
            <label htmlFor="comp-period" className="mb-1 block text-xs font-medium">
              Period
            </label>
            <select
              id="comp-period"
              className="jf-input text-xs"
              value={prefs.compensation?.period ?? 'annual'}
              onChange={(e) =>
                setPrefs((p) => ({
                  ...p,
                  compensation: {
                    currency: p.compensation?.currency ?? 'USD',
                    period: e.target.value as 'annual' | 'monthly' | 'hourly',
                    minimum: p.compensation?.minimum,
                    preferred: p.compensation?.preferred,
                  },
                }))
              }
            >
              <option value="annual">Annual</option>
              <option value="monthly">Monthly</option>
              <option value="hourly">Hourly</option>
            </select>
          </div>

          <div>
            <label htmlFor="comp-min" className="mb-1 block text-xs font-medium">
              Minimum ({currencySymbol})
            </label>
            <input
              id="comp-min"
              type="number"
              min={0}
              placeholder="e.g. 90000"
              className="jf-input text-xs tabular-nums"
              value={prefs.compensation?.minimum ?? ''}
              onChange={(e) =>
                setPrefs((p) => ({
                  ...p,
                  compensation: {
                    currency: p.compensation?.currency ?? 'USD',
                    period: p.compensation?.period ?? 'annual',
                    minimum: e.target.value === '' ? undefined : Number(e.target.value),
                    preferred: p.compensation?.preferred,
                  },
                }))
              }
            />
          </div>

          <div>
            <label htmlFor="comp-pref" className="mb-1 block text-xs font-medium">
              Preferred ({currencySymbol})
            </label>
            <input
              id="comp-pref"
              type="number"
              min={0}
              placeholder="e.g. 120000"
              className="jf-input text-xs tabular-nums"
              value={prefs.compensation?.preferred ?? ''}
              onChange={(e) =>
                setPrefs((p) => ({
                  ...p,
                  compensation: {
                    currency: p.compensation?.currency ?? 'USD',
                    period: p.compensation?.period ?? 'annual',
                    minimum: p.compensation?.minimum,
                    preferred: e.target.value === '' ? undefined : Number(e.target.value),
                  },
                }))
              }
            />
          </div>
        </div>
      </section>

      {/* Logistics: Relocation, Travel, Availability, Notice Period */}
      <section className="jf-group-padded grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label htmlFor="pref-relocate" className="mb-1 block text-xs font-medium">
            Willing to Relocate
          </label>
          <select
            id="pref-relocate"
            className="jf-input text-xs"
            value={prefs.willingToRelocate}
            onChange={(e) =>
              setPrefs((p) => ({
                ...p,
                willingToRelocate: e.target.value as JobPreferences['willingToRelocate'],
              }))
            }
          >
            <option value="unspecified">Unspecified</option>
            <option value="yes">Yes</option>
            <option value="conditional">Conditional</option>
            <option value="no">No</option>
          </select>
        </div>
        <div>
          <label htmlFor="pref-travel" className="mb-1 block text-xs font-medium">
            Max Travel %
          </label>
          <input
            id="pref-travel"
            type="number"
            min={0}
            max={100}
            placeholder="0–100"
            className="jf-input text-xs tabular-nums"
            value={prefs.maxTravelPercent ?? ''}
            onChange={(e) =>
              setPrefs((p) => ({
                ...p,
                maxTravelPercent: e.target.value === '' ? undefined : Number(e.target.value),
              }))
            }
          />
        </div>
        <div>
          <label htmlFor="pref-avail" className="mb-1 block text-xs font-medium">
            Availability Date
          </label>
          <input
            id="pref-avail"
            placeholder="YYYY-MM-DD"
            className="jf-input text-xs"
            value={prefs.availabilityDate ?? ''}
            onChange={(e) =>
              setPrefs((p) => ({ ...p, availabilityDate: e.target.value || undefined }))
            }
          />
        </div>
        <div>
          <label htmlFor="pref-notice" className="mb-1 block text-xs font-medium">
            Notice Period
          </label>
          <select
            id="pref-notice"
            className="jf-input text-xs"
            value={prefs.noticePeriod ?? 'unspecified'}
            onChange={(e) =>
              setPrefs((p) => ({
                ...p,
                noticePeriod: e.target.value as NoticePeriod,
              }))
            }
          >
            {(Object.keys(NOTICE_PERIOD_LABELS) as NoticePeriod[]).map((np) => (
              <option key={np} value={np}>
                {NOTICE_PERIOD_LABELS[np]}
              </option>
            ))}
          </select>
        </div>
      </section>

      {/* Explicit Work Authorization & Export Control */}
      <section className="jf-group-padded flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <h3 className="text-sm font-semibold">Work Authorization &amp; Export Control</h3>
            <InfoHint label="About Work Authorization">
              JobFit never infers work authorization, visa status, or export-control eligibility
              from your resume. Configure countries explicitly for automatic Eligibility checks and
              review-required Autofill.
            </InfoHint>
          </div>
          <button
            type="button"
            onClick={addWorkAuth}
            className="jf-btn-secondary shrink-0 px-2.5 py-1 text-xs"
          >
            + Add Country
          </button>
        </div>

        {prefs.workAuthorization.length === 0 ? (
          <p className="jf-muted text-xs">No countries configured yet.</p>
        ) : (
          <div className="flex flex-col gap-2.5">
            {prefs.workAuthorization.map((entry, idx) => (
              <div
                key={idx}
                className="flex flex-col gap-2.5 rounded-xl bg-[var(--jf-surface-subtle)]/70 p-3"
              >
                <div className="flex flex-wrap items-center gap-3">
                  <input
                    aria-label="Country ISO-2 code"
                    maxLength={2}
                    placeholder="US"
                    className="jf-input w-20 py-1 text-center text-xs uppercase"
                    value={entry.countryCode}
                    onChange={(e) =>
                      setPrefs((p) => ({
                        ...p,
                        workAuthorization: p.workAuthorization.map((item, i) =>
                          i === idx ? { ...item, countryCode: e.target.value.toUpperCase() } : item,
                        ),
                      }))
                    }
                  />
                  <label className="flex items-center gap-1.5 text-xs">
                    <input
                      type="checkbox"
                      checked={entry.authorized}
                      onChange={(e) =>
                        setPrefs((p) => ({
                          ...p,
                          workAuthorization: p.workAuthorization.map((item, i) =>
                            i === idx ? { ...item, authorized: e.target.checked } : item,
                          ),
                        }))
                      }
                    />
                    Authorized to work
                  </label>
                  <label className="flex items-center gap-1.5 text-xs">
                    <input
                      type="checkbox"
                      checked={Boolean(entry.requiresSponsorship)}
                      onChange={(e) =>
                        setPrefs((p) => ({
                          ...p,
                          workAuthorization: p.workAuthorization.map((item, i) =>
                            i === idx ? { ...item, requiresSponsorship: e.target.checked } : item,
                          ),
                        }))
                      }
                    />
                    Requires sponsorship
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setPrefs((p) => ({
                        ...p,
                        workAuthorization: p.workAuthorization.filter((_, i) => i !== idx),
                      }))
                    }
                    className="ml-auto text-xs font-medium text-rose-600 hover:underline dark:text-rose-400"
                  >
                    Remove
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor={`work-auth-visa-${idx}`}
                      className="jf-muted mb-1 block text-xs"
                    >
                      Visa / Citizenship Status (optional)
                    </label>
                    <input
                      id={`work-auth-visa-${idx}`}
                      placeholder="e.g. US Citizen, Permanent Resident, H-1B, F-1 OPT"
                      className="jf-input py-1.5 text-xs"
                      value={entry.visaOrStatusType ?? ''}
                      onChange={(e) =>
                        setPrefs((p) => ({
                          ...p,
                          workAuthorization: p.workAuthorization.map((item, i) =>
                            i === idx
                              ? { ...item, visaOrStatusType: e.target.value || undefined }
                              : item,
                          ),
                        }))
                      }
                    />
                  </div>
                  <div>
                    <label
                      htmlFor={`work-auth-export-${idx}`}
                      className="jf-muted mb-1 block text-xs"
                    >
                      U.S. Person / Export Control (ITAR/EAR)
                    </label>
                    <select
                      id={`work-auth-export-${idx}`}
                      className="jf-input py-1.5 text-xs"
                      value={entry.exportControlEligible ?? 'unspecified'}
                      onChange={(e) =>
                        setPrefs((p) => ({
                          ...p,
                          workAuthorization: p.workAuthorization.map((item, i) =>
                            i === idx
                              ? {
                                  ...item,
                                  exportControlEligible: e.target.value as
                                    'yes' | 'no' | 'unspecified',
                                }
                              : item,
                          ),
                        }))
                      }
                    >
                      <option value="unspecified">Unspecified</option>
                      <option value="yes">Yes (ITAR / EAR eligible)</option>
                      <option value="no">No</option>
                    </select>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Security Clearance (Optional, Sensitive Eligibility) */}
      <section className="jf-group-padded flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <h3 className="text-sm font-semibold">Security Clearance</h3>
            <InfoHint label="About Security Clearance">
              Optional and never inferred from resumes. Used to flag active vs. obtainable clearance
              conflicts in Eligibility Evaluation and to populate review-required Autofill fields.
            </InfoHint>
          </div>
          {prefs.securityClearance && (
            <button
              type="button"
              onClick={() => setPrefs((p) => ({ ...p, securityClearance: undefined }))}
              className="text-xs font-medium text-rose-600 hover:underline dark:text-rose-400"
            >
              Clear
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="pref-clearance-level" className="mb-1 block text-xs font-medium">
              Clearance Level
            </label>
            <select
              id="pref-clearance-level"
              className="jf-input text-xs"
              value={prefs.securityClearance?.level ?? ''}
              onChange={(e) => {
                const val = e.target.value as SecurityClearanceLevel | '';
                if (!val) {
                  setPrefs((p) => ({ ...p, securityClearance: undefined }));
                  return;
                }
                setPrefs((p) => {
                  const prevStatus = p.securityClearance?.status;
                  const nextStatus: SecurityClearanceStatus =
                    val === 'none'
                      ? prevStatus === 'not_eligible'
                        ? 'not_eligible'
                        : 'eligible_willing'
                      : (prevStatus ?? 'active');
                  return {
                    ...p,
                    securityClearance: { level: val, status: nextStatus },
                  };
                });
              }}
            >
              <option value="">Not configured</option>
              {(Object.keys(SECURITY_CLEARANCE_LEVEL_LABELS) as SecurityClearanceLevel[]).map(
                (lvl) => (
                  <option key={lvl} value={lvl}>
                    {SECURITY_CLEARANCE_LEVEL_LABELS[lvl]}
                  </option>
                ),
              )}
            </select>
          </div>
          <div>
            <label htmlFor="pref-clearance-status" className="mb-1 block text-xs font-medium">
              Clearance Status
            </label>
            <select
              id="pref-clearance-status"
              disabled={!prefs.securityClearance}
              className="jf-input text-xs disabled:opacity-50"
              value={prefs.securityClearance?.status ?? 'eligible_willing'}
              onChange={(e) =>
                setPrefs((p) => ({
                  ...p,
                  securityClearance: {
                    level: p.securityClearance?.level ?? 'none',
                    status: e.target.value as SecurityClearanceStatus,
                  },
                }))
              }
            >
              {(Object.keys(SECURITY_CLEARANCE_STATUS_LABELS) as SecurityClearanceStatus[]).map(
                (st) => {
                  const heldOnly =
                    st === 'active' || st === 'inactive_reinstatable' || st === 'expired';
                  const disabled = prefs.securityClearance?.level === 'none' && heldOnly;
                  return (
                    <option key={st} value={st} disabled={disabled}>
                      {SECURITY_CLEARANCE_STATUS_LABELS[st]}
                    </option>
                  );
                },
              )}
            </select>
          </div>
        </div>
      </section>

      {/* Common Application Form Defaults (Review-Required in Autofill) */}
      <section className="jf-group-padded flex flex-col gap-3">
        <div className="flex items-center gap-1.5">
          <h3 className="text-sm font-semibold">Application Form Defaults</h3>
          <InfoHint label="About Application Form Defaults">
            Optional defaults for recurring questions on Workday, Greenhouse, Lever, and Ashby. All
            defaults stay unchecked for your explicit review in Autofill Preview.
          </InfoHint>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="pref-referral-source" className="mb-1 block text-xs font-medium">
              Default Application Source (&ldquo;How did you hear about us?&rdquo;)
            </label>
            <input
              id="pref-referral-source"
              list="jf-referral-sources"
              placeholder="e.g. LinkedIn, Company Careers Page"
              className="jf-input text-xs"
              value={prefs.defaultReferralSource ?? ''}
              onChange={(e) =>
                setPrefs((p) => ({ ...p, defaultReferralSource: e.target.value || undefined }))
              }
            />
            <datalist id="jf-referral-sources">
              {REFERRAL_SOURCE_SUGGESTIONS.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </div>
          <div>
            <label htmlFor="pref-referrer-name" className="mb-1 block text-xs font-medium">
              Default Referrer Name (optional)
            </label>
            <input
              id="pref-referrer-name"
              placeholder="Leave blank unless referred"
              className="jf-input text-xs"
              value={prefs.defaultReferrerName ?? ''}
              onChange={(e) =>
                setPrefs((p) => ({ ...p, defaultReferrerName: e.target.value || undefined }))
              }
            />
          </div>
          <div>
            <label htmlFor="pref-prev-employed" className="mb-1 block text-xs font-medium">
              Previously Employed by Company (Default)
            </label>
            <select
              id="pref-prev-employed"
              className="jf-input text-xs"
              value={prefs.previouslyEmployedDefault ?? 'unspecified'}
              onChange={(e) =>
                setPrefs((p) => ({
                  ...p,
                  previouslyEmployedDefault: e.target.value as 'no' | 'yes' | 'unspecified',
                }))
              }
            >
              <option value="unspecified">Unspecified</option>
              <option value="no">No (review per company)</option>
              <option value="yes">Yes</option>
            </select>
          </div>
          <div>
            <label htmlFor="pref-min-age" className="mb-1 block text-xs font-medium">
              Minimum Legal Age Confirmation (18+)
            </label>
            <select
              id="pref-min-age"
              className="jf-input text-xs"
              value={prefs.meetsMinimumAge ?? 'unspecified'}
              onChange={(e) =>
                setPrefs((p) => ({
                  ...p,
                  meetsMinimumAge: e.target.value as 'yes' | 'no' | 'unspecified',
                }))
              }
            >
              <option value="unspecified">Unspecified</option>
              <option value="yes">Yes, at least 18 years old</option>
              <option value="no">No (under 18)</option>
            </select>
          </div>
        </div>
      </section>

      {/* Cross-Industry Operational Preferences */}
      <section className="jf-group-padded flex flex-col gap-3">
        <div className="flex items-center gap-1.5">
          <h3 className="text-sm font-semibold">Operational &amp; Schedule Preferences</h3>
          <InfoHint label="About Operational Preferences">
            Helpful for healthcare, operations, logistics, field engineering, and retail roles. Used
            for Eligibility review; license numbers are never stored or autofilled.
          </InfoHint>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="pref-drivers-license" className="mb-1 block text-xs font-medium">
              Valid Driver&apos;s License
            </label>
            <select
              id="pref-drivers-license"
              className="jf-input text-xs"
              value={prefs.hasValidDriversLicense ?? 'unspecified'}
              onChange={(e) =>
                setPrefs((p) => ({
                  ...p,
                  hasValidDriversLicense: e.target.value as 'yes' | 'no' | 'unspecified',
                }))
              }
            >
              <option value="unspecified">Unspecified</option>
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </select>
          </div>
          <div>
            <div className="mb-1.5 text-xs font-medium">Shift / Schedule Availability</div>
            <div
              role="group"
              aria-label="Shift and schedule availability"
              className="flex flex-wrap gap-1.5"
            >
              {SHIFT_OPTIONS.map((opt) => {
                const active = (prefs.shiftAvailability ?? []).includes(opt.value);
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      setPrefs((p) => ({
                        ...p,
                        shiftAvailability: toggleInArray(p.shiftAvailability ?? [], opt.value),
                      }))
                    }
                    className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                      active
                        ? 'bg-[var(--jf-accent)] text-[var(--jf-accent-fg)]'
                        : 'bg-[var(--jf-surface-subtle)] text-[var(--jf-fg)] hover:bg-[var(--jf-surface-hover)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>
    </form>
  );
}
