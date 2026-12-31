import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { RefreshCwIcon, XIcon } from '../../components/Icons';
import { InfoHint } from '../../components/InfoHint';
import type {
  CredentialItem,
  DegreeLevel,
  EducationItem,
  EmploymentType,
  ExperienceItem,
  LanguageItem,
  MasterProfile,
  PhoneDeviceType,
  ProfileLink,
  ProjectItem,
  SkillRecord,
} from '../../domain/profile/schemas';
import { ResumeToProfileSyncModal } from './ResumeToProfileSyncModal';

interface MasterProfileEditorProps {
  initialProfile: MasterProfile;
  onSave: (
    profile: MasterProfile,
  ) => Promise<{ ok: true; data: MasterProfile } | { ok: false; error: string }>;
  onSyncedFromResume?: (updated: MasterProfile) => void;
}

const INPUT_CLASS = 'jf-input text-sm';

function normalizeKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9+#.-]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function splitLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

export function MasterProfileEditor({
  initialProfile,
  onSave,
  onSyncedFromResume,
}: MasterProfileEditorProps) {
  const [profile, setProfile] = useState<MasterProfile>(initialProfile);
  const [highlightsTextById, setHighlightsTextById] = useState<Record<string, string>>(() =>
    Object.fromEntries(initialProfile.experience.map((e) => [e.id, e.highlights.join('\n')])),
  );
  const [achievementsText, setAchievementsText] = useState(() =>
    initialProfile.achievements.join('\n'),
  );
  const [customFieldRows, setCustomFieldRows] = useState<
    Array<{ id: string; key: string; value: string }>
  >(() =>
    Object.entries(initialProfile.customFields ?? {}).map(([key, value], idx) => ({
      id: `cf_${idx}_${key}`,
      key,
      value,
    })),
  );
  const [skillDraft, setSkillDraft] = useState('');
  const skillInputRef = useRef<HTMLInputElement>(null);
  const [showSyncModal, setShowSyncModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(
    null,
  );

  const handleSubmit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setSaving(true);
    setStatusMessage(null);
    const customFieldsRecord: Record<string, string> = {};
    for (const row of customFieldRows) {
      const k = row.key.trim();
      const v = row.value.trim();
      if (k && v) {
        customFieldsRecord[k] = v;
      }
    }
    const draft: MasterProfile = {
      ...profile,
      experience: profile.experience.map((exp) => ({
        ...exp,
        highlights: splitLines(highlightsTextById[exp.id] ?? exp.highlights.join('\n')),
      })),
      achievements: splitLines(achievementsText),
      customFields: customFieldsRecord,
    };
    const res = await onSave(draft);
    setSaving(false);
    if (res.ok) {
      setProfile(res.data);
      setHighlightsTextById(
        Object.fromEntries(res.data.experience.map((exp) => [exp.id, exp.highlights.join('\n')])),
      );
      setAchievementsText(res.data.achievements.join('\n'));
      setCustomFieldRows(
        Object.entries(res.data.customFields ?? {}).map(([key, value], idx) => ({
          id: `cf_${idx}_${key}`,
          key,
          value,
        })),
      );
      setStatusMessage({ kind: 'ok', text: 'Master Profile saved and encrypted locally.' });
    } else {
      setStatusMessage({ kind: 'error', text: res.error });
    }
  };

  const addExperience = (): void => {
    const item: ExperienceItem = {
      id: `exp_${crypto.randomUUID().slice(0, 8)}`,
      company: '',
      title: '',
      startDate: new Date().toISOString().slice(0, 7),
      isCurrent: false,
      highlights: [],
      skillsUsed: [],
      evidenceIds: [],
    };
    setProfile((p) => ({ ...p, experience: [...p.experience, item] }));
  };

  const addEducation = (): void => {
    const item: EducationItem = {
      id: `edu_${crypto.randomUUID().slice(0, 8)}`,
      institution: '',
      honors: [],
      evidenceIds: [],
    };
    setProfile((p) => ({ ...p, education: [...p.education, item] }));
  };

  const commitSkillCapsule = (raw: string): void => {
    const cleaned = raw.trim().replace(/,+$/, '').trim();
    if (!cleaned) return;
    const key = normalizeKey(cleaned);
    if (!key) return;
    setProfile((p) => {
      if (p.skills.some((s) => s.normalizedKey.toLowerCase() === key.toLowerCase())) {
        return p;
      }
      const item: SkillRecord = {
        id: `sk_${crypto.randomUUID().slice(0, 8)}`,
        name: cleaned,
        normalizedKey: key,
        provenance: 'user_confirmed',
        evidenceIds: [],
      };
      return { ...p, skills: [...p.skills, item] };
    });
    setSkillDraft('');
  };

  const handleSkillKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      commitSkillCapsule(skillDraft);
      return;
    }
    if (e.key === 'Backspace' && skillDraft === '' && profile.skills.length > 0) {
      setProfile((p) => ({ ...p, skills: p.skills.slice(0, -1) }));
    }
  };

  const toggleSkillLearning = (skillId: string): void => {
    setProfile((p) => ({
      ...p,
      skills: p.skills.map((s) =>
        s.id === skillId
          ? {
              ...s,
              provenance:
                s.provenance === 'currently_learning' ? 'user_confirmed' : 'currently_learning',
            }
          : s,
      ),
    }));
  };

  const addCredential = (): void => {
    const item: CredentialItem = {
      id: `cred_${crypto.randomUUID().slice(0, 8)}`,
      kind: 'certification',
      name: '',
      evidenceIds: [],
    };
    setProfile((p) => ({ ...p, credentials: [...p.credentials, item] }));
  };

  const addProject = (): void => {
    const item: ProjectItem = {
      id: `proj_${crypto.randomUUID().slice(0, 8)}`,
      name: '',
      highlights: [],
      skillsUsed: [],
      evidenceIds: [],
    };
    setProfile((p) => ({ ...p, projects: [...p.projects, item] }));
  };

  const addLanguage = (): void => {
    const item: LanguageItem = {
      id: `lang_${crypto.randomUUID().slice(0, 8)}`,
      language: '',
      proficiency: 'professional',
    };
    setProfile((p) => ({ ...p, languages: [...p.languages, item] }));
  };

  const addOtherLink = (): void => {
    const link: ProfileLink = {
      id: `lnk_${crypto.randomUUID().slice(0, 8)}`,
      label: '',
      url: 'https://',
    };
    setProfile((p) => ({ ...p, links: { ...p.links, other: [...p.links.other, link] } }));
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-1.5">
            <h2 className="text-lg font-semibold tracking-tight">Master Candidate Profile</h2>
            <InfoHint label="About Master Profile">
              Your primary verified source of truth for Autofill and Candidate Fit. Stored encrypted
              in your local vault—never uploaded without your explicit action.
            </InfoHint>
          </div>
          <p className="jf-muted mt-0.5 text-sm">
            Verified personal facts used for Autofill and Candidate Fit.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowSyncModal(true)}
            className="jf-btn-secondary px-3 py-2 text-xs"
          >
            <RefreshCwIcon className="h-3.5 w-3.5" />
            <span>Sync from Resume…</span>
          </button>
          <button type="submit" disabled={saving} className="jf-btn-primary px-4 py-2 text-sm">
            {saving ? 'Saving...' : 'Save Profile'}
          </button>
        </div>
      </div>

      {statusMessage && (
        <div
          role={statusMessage.kind === 'error' ? 'alert' : 'status'}
          className={`rounded-md border px-3 py-2 text-xs ${
            statusMessage.kind === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200'
              : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200'
          }`}
        >
          {statusMessage.text}
        </div>
      )}

      {/* Identity */}
      <fieldset className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold">Identity</legend>
        <div>
          <label htmlFor="first-name" className="mb-1 block text-xs font-medium">
            First Name
          </label>
          <input
            id="first-name"
            className={INPUT_CLASS}
            value={profile.identity.firstName}
            onChange={(e) =>
              setProfile((p) => ({ ...p, identity: { ...p.identity, firstName: e.target.value } }))
            }
          />
        </div>
        <div>
          <label htmlFor="last-name" className="mb-1 block text-xs font-medium">
            Last Name
          </label>
          <input
            id="last-name"
            className={INPUT_CLASS}
            value={profile.identity.lastName}
            onChange={(e) =>
              setProfile((p) => ({ ...p, identity: { ...p.identity, lastName: e.target.value } }))
            }
          />
        </div>
        <div>
          <label htmlFor="middle-name" className="mb-1 block text-xs font-medium">
            Middle Name (optional)
          </label>
          <input
            id="middle-name"
            className={INPUT_CLASS}
            value={profile.identity.middleName ?? ''}
            onChange={(e) =>
              setProfile((p) => ({
                ...p,
                identity: { ...p.identity, middleName: e.target.value || undefined },
              }))
            }
          />
        </div>
        <div>
          <label htmlFor="preferred-name" className="mb-1 block text-xs font-medium">
            Preferred Name (optional)
          </label>
          <input
            id="preferred-name"
            className={INPUT_CLASS}
            value={profile.identity.preferredName ?? ''}
            onChange={(e) =>
              setProfile((p) => ({
                ...p,
                identity: { ...p.identity, preferredName: e.target.value || undefined },
              }))
            }
          />
        </div>
        <div>
          <label htmlFor="identity-pronouns" className="mb-1 block text-xs font-medium">
            Pronouns (optional)
          </label>
          <input
            id="identity-pronouns"
            placeholder="e.g. she/her, he/him, they/them"
            className={INPUT_CLASS}
            value={profile.identity.pronouns ?? ''}
            onChange={(e) =>
              setProfile((p) => ({
                ...p,
                identity: { ...p.identity, pronouns: e.target.value || undefined },
              }))
            }
          />
        </div>
      </fieldset>

      {/* Contact */}
      <fieldset className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold">Contact &amp; Location</legend>
        <div>
          <label htmlFor="contact-email" className="mb-1 block text-xs font-medium">
            Email
          </label>
          <input
            id="contact-email"
            type="email"
            className={INPUT_CLASS}
            value={profile.contact.email ?? ''}
            onChange={(e) =>
              setProfile((p) => ({
                ...p,
                contact: { ...p.contact, email: e.target.value || undefined },
              }))
            }
          />
        </div>
        <div>
          <label htmlFor="contact-phone" className="mb-1 block text-xs font-medium">
            Phone
          </label>
          <input
            id="contact-phone"
            type="tel"
            className={INPUT_CLASS}
            value={profile.contact.phone ?? ''}
            onChange={(e) =>
              setProfile((p) => ({
                ...p,
                contact: { ...p.contact, phone: e.target.value || undefined },
              }))
            }
          />
        </div>
        <div>
          <label htmlFor="contact-phone-code" className="mb-1 block text-xs font-medium">
            Phone Country Code (optional)
          </label>
          <input
            id="contact-phone-code"
            placeholder="e.g. +1, +44, +61"
            className={INPUT_CLASS}
            value={profile.contact.phoneCountryCode ?? ''}
            onChange={(e) =>
              setProfile((p) => ({
                ...p,
                contact: { ...p.contact, phoneCountryCode: e.target.value || undefined },
              }))
            }
          />
        </div>
        <div>
          <label htmlFor="contact-phone-type" className="mb-1 block text-xs font-medium">
            Phone Device Type (optional)
          </label>
          <select
            id="contact-phone-type"
            className={INPUT_CLASS}
            value={profile.contact.phoneDeviceType ?? ''}
            onChange={(e) =>
              setProfile((p) => ({
                ...p,
                contact: {
                  ...p.contact,
                  phoneDeviceType: (e.target.value || undefined) as PhoneDeviceType | undefined,
                },
              }))
            }
          >
            <option value="">Unspecified</option>
            <option value="mobile">Mobile</option>
            <option value="home">Home</option>
            <option value="work">Work</option>
          </select>
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="contact-addr1" className="mb-1 block text-xs font-medium">
            Street Address
          </label>
          <input
            id="contact-addr1"
            className={INPUT_CLASS}
            value={profile.contact.addressLine1 ?? ''}
            onChange={(e) =>
              setProfile((p) => ({
                ...p,
                contact: { ...p.contact, addressLine1: e.target.value || undefined },
              }))
            }
          />
        </div>
        <div>
          <label htmlFor="contact-city" className="mb-1 block text-xs font-medium">
            City
          </label>
          <input
            id="contact-city"
            className={INPUT_CLASS}
            value={profile.contact.city ?? ''}
            onChange={(e) =>
              setProfile((p) => ({
                ...p,
                contact: { ...p.contact, city: e.target.value || undefined },
              }))
            }
          />
        </div>
        <div>
          <label htmlFor="contact-state" className="mb-1 block text-xs font-medium">
            State / Province
          </label>
          <input
            id="contact-state"
            className={INPUT_CLASS}
            value={profile.contact.stateOrProvince ?? ''}
            onChange={(e) =>
              setProfile((p) => ({
                ...p,
                contact: { ...p.contact, stateOrProvince: e.target.value || undefined },
              }))
            }
          />
        </div>
        <div>
          <label htmlFor="contact-postal" className="mb-1 block text-xs font-medium">
            Postal Code
          </label>
          <input
            id="contact-postal"
            className={INPUT_CLASS}
            value={profile.contact.postalCode ?? ''}
            onChange={(e) =>
              setProfile((p) => ({
                ...p,
                contact: { ...p.contact, postalCode: e.target.value || undefined },
              }))
            }
          />
        </div>
        <div>
          <label htmlFor="contact-country" className="mb-1 block text-xs font-medium">
            Country
          </label>
          <input
            id="contact-country"
            className={INPUT_CLASS}
            value={profile.contact.country ?? ''}
            onChange={(e) =>
              setProfile((p) => ({
                ...p,
                contact: { ...p.contact, country: e.target.value || undefined },
              }))
            }
          />
        </div>
      </fieldset>

      {/* Links */}
      <fieldset className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <legend className="text-sm font-semibold">Professional Links</legend>
          <button
            type="button"
            onClick={addOtherLink}
            className="text-xs font-medium text-slate-700 underline dark:text-slate-300"
          >
            + Add Link
          </button>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label htmlFor="link-linkedin" className="mb-1 block text-xs font-medium">
              LinkedIn URL
            </label>
            <input
              id="link-linkedin"
              type="url"
              placeholder="https://linkedin.com/in/..."
              className={INPUT_CLASS}
              value={profile.links.linkedin ?? ''}
              onChange={(e) =>
                setProfile((p) => ({
                  ...p,
                  links: { ...p.links, linkedin: e.target.value || undefined },
                }))
              }
            />
          </div>
          <div>
            <label htmlFor="link-github" className="mb-1 block text-xs font-medium">
              GitHub URL
            </label>
            <input
              id="link-github"
              type="url"
              placeholder="https://github.com/..."
              className={INPUT_CLASS}
              value={profile.links.github ?? ''}
              onChange={(e) =>
                setProfile((p) => ({
                  ...p,
                  links: { ...p.links, github: e.target.value || undefined },
                }))
              }
            />
          </div>
          <div>
            <label htmlFor="link-portfolio" className="mb-1 block text-xs font-medium">
              Portfolio URL
            </label>
            <input
              id="link-portfolio"
              type="url"
              placeholder="https://..."
              className={INPUT_CLASS}
              value={profile.links.portfolio ?? ''}
              onChange={(e) =>
                setProfile((p) => ({
                  ...p,
                  links: { ...p.links, portfolio: e.target.value || undefined },
                }))
              }
            />
          </div>
        </div>
        {profile.links.other.map((link, idx) => (
          <div key={link.id} className="grid grid-cols-1 gap-2 sm:grid-cols-5">
            <input
              aria-label="Link label"
              placeholder="Label (e.g. Scholar)"
              className={`${INPUT_CLASS} sm:col-span-2`}
              value={link.label}
              onChange={(e) =>
                setProfile((p) => ({
                  ...p,
                  links: {
                    ...p.links,
                    other: p.links.other.map((item, i) =>
                      i === idx ? { ...item, label: e.target.value } : item,
                    ),
                  },
                }))
              }
            />
            <input
              aria-label="Link URL"
              type="url"
              placeholder="https://..."
              className={`${INPUT_CLASS} sm:col-span-2`}
              value={link.url}
              onChange={(e) =>
                setProfile((p) => ({
                  ...p,
                  links: {
                    ...p.links,
                    other: p.links.other.map((item, i) =>
                      i === idx ? { ...item, url: e.target.value } : item,
                    ),
                  },
                }))
              }
            />
            <button
              type="button"
              onClick={() =>
                setProfile((p) => ({
                  ...p,
                  links: { ...p.links, other: p.links.other.filter((_, i) => i !== idx) },
                }))
              }
              className="rounded border border-slate-300 px-2 py-1 text-xs text-rose-700 hover:bg-rose-50 dark:border-slate-700 dark:text-rose-300"
            >
              Remove
            </button>
          </div>
        ))}
      </fieldset>

      {/* Summary */}
      <div>
        <label htmlFor="profile-summary" className="mb-1 block text-sm font-semibold">
          Professional Summary
        </label>
        <textarea
          id="profile-summary"
          rows={3}
          className={INPUT_CLASS}
          value={profile.summary ?? ''}
          onChange={(e) => setProfile((p) => ({ ...p, summary: e.target.value || undefined }))}
        />
      </div>

      {/* Employment Experience */}
      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">
            Employment Experience ({profile.experience.length})
          </h3>
          <button
            type="button"
            onClick={addExperience}
            className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            + Add Experience
          </button>
        </div>
        {profile.experience.map((exp, idx) => (
          <div
            key={exp.id}
            className="flex flex-col gap-2.5 rounded-lg border border-slate-200 p-3 dark:border-slate-800"
          >
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                aria-label="Job title"
                placeholder="Job Title *"
                className={INPUT_CLASS}
                value={exp.title}
                onChange={(e) =>
                  setProfile((p) => ({
                    ...p,
                    experience: p.experience.map((x, i) =>
                      i === idx ? { ...x, title: e.target.value } : x,
                    ),
                  }))
                }
              />
              <input
                aria-label="Company"
                placeholder="Company *"
                className={INPUT_CLASS}
                value={exp.company}
                onChange={(e) =>
                  setProfile((p) => ({
                    ...p,
                    experience: p.experience.map((x, i) =>
                      i === idx ? { ...x, company: e.target.value } : x,
                    ),
                  }))
                }
              />
              <input
                aria-label="Start date"
                placeholder="Start Date (YYYY or YYYY-MM) *"
                className={INPUT_CLASS}
                value={exp.startDate}
                onChange={(e) =>
                  setProfile((p) => ({
                    ...p,
                    experience: p.experience.map((x, i) =>
                      i === idx ? { ...x, startDate: e.target.value } : x,
                    ),
                  }))
                }
              />
              <div className="flex items-center gap-2">
                <input
                  aria-label="End date"
                  placeholder="End Date (YYYY-MM)"
                  disabled={exp.isCurrent}
                  className={INPUT_CLASS}
                  value={exp.endDate ?? ''}
                  onChange={(e) =>
                    setProfile((p) => ({
                      ...p,
                      experience: p.experience.map((x, i) =>
                        i === idx ? { ...x, endDate: e.target.value || undefined } : x,
                      ),
                    }))
                  }
                />
                <label className="flex shrink-0 items-center gap-1 text-xs">
                  <input
                    type="checkbox"
                    checked={exp.isCurrent}
                    onChange={(e) =>
                      setProfile((p) => ({
                        ...p,
                        experience: p.experience.map((x, i) =>
                          i === idx
                            ? {
                                ...x,
                                isCurrent: e.target.checked,
                                endDate: e.target.checked ? undefined : x.endDate,
                              }
                            : x,
                        ),
                      }))
                    }
                  />
                  Current
                </label>
              </div>
              <select
                aria-label="Employment type"
                className={INPUT_CLASS}
                value={exp.employmentType ?? ''}
                onChange={(e) =>
                  setProfile((p) => ({
                    ...p,
                    experience: p.experience.map((x, i) =>
                      i === idx
                        ? {
                            ...x,
                            employmentType: (e.target.value || undefined) as
                              EmploymentType | undefined,
                          }
                        : x,
                    ),
                  }))
                }
              >
                <option value="">Employment type (optional)</option>
                <option value="full_time">Full-time</option>
                <option value="part_time">Part-time</option>
                <option value="contract">Contract</option>
                <option value="internship">Internship</option>
                <option value="freelance">Freelance</option>
                <option value="other">Other</option>
              </select>
              <input
                placeholder="Location (optional)"
                className={INPUT_CLASS}
                value={exp.location ?? ''}
                onChange={(e) =>
                  setProfile((p) => ({
                    ...p,
                    experience: p.experience.map((x, i) =>
                      i === idx ? { ...x, location: e.target.value || undefined } : x,
                    ),
                  }))
                }
              />
            </div>
            <textarea
              aria-label="Experience highlights"
              rows={2}
              placeholder="Key highlights (one per line)"
              className={INPUT_CLASS}
              value={highlightsTextById[exp.id] ?? exp.highlights.join('\n')}
              onChange={(e) =>
                setHighlightsTextById((prev) => ({ ...prev, [exp.id]: e.target.value }))
              }
            />
            <button
              type="button"
              onClick={() =>
                setProfile((p) => ({
                  ...p,
                  experience: p.experience.filter((_, i) => i !== idx),
                }))
              }
              className="self-end text-xs text-rose-700 underline dark:text-rose-300"
            >
              Remove Experience
            </button>
          </div>
        ))}
      </section>

      {/* Education */}
      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">Education ({profile.education.length})</h3>
          <button
            type="button"
            onClick={addEducation}
            className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            + Add Education
          </button>
        </div>
        {profile.education.map((edu, idx) => (
          <div
            key={edu.id}
            className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-2 dark:border-slate-800"
          >
            <input
              placeholder="Institution *"
              className={INPUT_CLASS}
              value={edu.institution}
              onChange={(e) =>
                setProfile((p) => ({
                  ...p,
                  education: p.education.map((x, i) =>
                    i === idx ? { ...x, institution: e.target.value } : x,
                  ),
                }))
              }
            />
            <select
              aria-label="Degree level"
              className={INPUT_CLASS}
              value={edu.degreeLevel ?? ''}
              onChange={(e) =>
                setProfile((p) => ({
                  ...p,
                  education: p.education.map((x, i) =>
                    i === idx
                      ? {
                          ...x,
                          degreeLevel: (e.target.value || undefined) as DegreeLevel | undefined,
                        }
                      : x,
                  ),
                }))
              }
            >
              <option value="">Degree level (optional)</option>
              <option value="high_school">High School</option>
              <option value="associate">Associate</option>
              <option value="bachelor">Bachelor&apos;s</option>
              <option value="master">Master&apos;s</option>
              <option value="doctorate">Doctorate</option>
              <option value="bootcamp">Bootcamp / Trade Program</option>
              <option value="other">Other</option>
            </select>
            <input
              placeholder="Degree (e.g. BS, BSN, MBA)"
              className={INPUT_CLASS}
              value={edu.degree ?? ''}
              onChange={(e) =>
                setProfile((p) => ({
                  ...p,
                  education: p.education.map((x, i) =>
                    i === idx ? { ...x, degree: e.target.value || undefined } : x,
                  ),
                }))
              }
            />
            <input
              placeholder="Field of Study"
              className={INPUT_CLASS}
              value={edu.fieldOfStudy ?? ''}
              onChange={(e) =>
                setProfile((p) => ({
                  ...p,
                  education: p.education.map((x, i) =>
                    i === idx ? { ...x, fieldOfStudy: e.target.value || undefined } : x,
                  ),
                }))
              }
            />
            <input
              placeholder="Start Date (YYYY or YYYY-MM)"
              className={INPUT_CLASS}
              value={edu.startDate ?? ''}
              onChange={(e) =>
                setProfile((p) => ({
                  ...p,
                  education: p.education.map((x, i) =>
                    i === idx ? { ...x, startDate: e.target.value || undefined } : x,
                  ),
                }))
              }
            />
            <input
              placeholder="End / Graduation Date (YYYY or YYYY-MM)"
              className={INPUT_CLASS}
              value={edu.endDate ?? ''}
              onChange={(e) =>
                setProfile((p) => ({
                  ...p,
                  education: p.education.map((x, i) =>
                    i === idx ? { ...x, endDate: e.target.value || undefined } : x,
                  ),
                }))
              }
            />
            <button
              type="button"
              onClick={() =>
                setProfile((p) => ({
                  ...p,
                  education: p.education.filter((_, i) => i !== idx),
                }))
              }
              className="justify-self-end text-xs text-rose-700 underline sm:col-span-2 dark:text-rose-300"
            >
              Remove Education
            </button>
          </div>
        ))}
      </section>

      {/* Skills — Auto-Growing Capsule Editor (Q10) */}
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <label htmlFor="profile-skills-input" className="text-sm font-semibold">
              Skills ({profile.skills.length})
            </label>
            <InfoHint label="Managing skill capsules">
              Type a skill and press Enter or comma to add a capsule. Click any capsule to toggle
              between <strong>Verified</strong> and <strong>Learning</strong> (learning skills count
              as partial support in Job Fit).
            </InfoHint>
          </div>
          <span className="jf-muted text-xs">Click a capsule to toggle Learning</span>
        </div>

        <div className="jf-token-box cursor-text" onClick={() => skillInputRef.current?.focus()}>
          {profile.skills.map((skill) => {
            const isLearning = skill.provenance === 'currently_learning';
            return (
              <span
                key={skill.id}
                className={`jf-capsule ${
                  isLearning ? 'bg-amber-500/15 text-amber-900 dark:text-amber-200' : ''
                }`}
              >
                <button
                  type="button"
                  title={
                    isLearning
                      ? 'Currently Learning — click to mark Verified'
                      : 'Verified — click to mark Currently Learning'
                  }
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleSkillLearning(skill.id);
                  }}
                  className="inline-flex items-center gap-1 text-left"
                >
                  <span>{skill.name}</span>
                  {isLearning && (
                    <span className="rounded-full bg-amber-500/20 px-1.5 text-xs font-semibold">
                      Learning
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  aria-label={`Remove skill ${skill.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setProfile((p) => ({
                      ...p,
                      skills: p.skills.filter((s) => s.id !== skill.id),
                    }));
                  }}
                  className="jf-muted inline-flex h-4 w-4 items-center justify-center rounded-full hover:bg-[var(--jf-surface-subtle)] hover:text-[var(--jf-fg)]"
                >
                  <XIcon className="h-3 w-3" />
                </button>
              </span>
            );
          })}
          <input
            ref={skillInputRef}
            id="profile-skills-input"
            aria-label="Add skill"
            type="text"
            value={skillDraft}
            onChange={(e) => setSkillDraft(e.target.value)}
            onKeyDown={handleSkillKeyDown}
            onBlur={() => {
              if (skillDraft.trim()) commitSkillCapsule(skillDraft);
            }}
            placeholder={
              profile.skills.length === 0
                ? 'Type a skill and press Enter (e.g. TypeScript, SQL, Epic EHR)...'
                : 'Add another skill...'
            }
            className="min-w-[140px] flex-1 bg-transparent py-0.5 text-sm text-[var(--jf-fg)] placeholder:text-[var(--jf-fg-muted)]/75 focus:outline-none"
          />
        </div>
      </section>

      {/* Certifications & Licenses */}
      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">
            Certifications &amp; Licenses ({profile.credentials.length})
          </h3>
          <button
            type="button"
            onClick={addCredential}
            className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            + Add Credential
          </button>
        </div>
        {profile.credentials.map((cred, idx) => (
          <div
            key={cred.id}
            className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-3 dark:border-slate-800"
          >
            <select
              aria-label="Credential kind"
              className={INPUT_CLASS}
              value={cred.kind}
              onChange={(e) =>
                setProfile((p) => ({
                  ...p,
                  credentials: p.credentials.map((x, i) =>
                    i === idx ? { ...x, kind: e.target.value as 'certification' | 'license' } : x,
                  ),
                }))
              }
            >
              <option value="certification">Certification</option>
              <option value="license">License</option>
            </select>
            <input
              placeholder="Name (e.g. RN, CPA, AWS SAA) *"
              className={INPUT_CLASS}
              value={cred.name}
              onChange={(e) =>
                setProfile((p) => ({
                  ...p,
                  credentials: p.credentials.map((x, i) =>
                    i === idx ? { ...x, name: e.target.value } : x,
                  ),
                }))
              }
            />
            <input
              placeholder="Jurisdiction / State (optional)"
              className={INPUT_CLASS}
              value={cred.jurisdiction ?? ''}
              onChange={(e) =>
                setProfile((p) => ({
                  ...p,
                  credentials: p.credentials.map((x, i) =>
                    i === idx ? { ...x, jurisdiction: e.target.value || undefined } : x,
                  ),
                }))
              }
            />
            <input
              placeholder="Issuer (optional)"
              className={INPUT_CLASS}
              value={cred.issuer ?? ''}
              onChange={(e) =>
                setProfile((p) => ({
                  ...p,
                  credentials: p.credentials.map((x, i) =>
                    i === idx ? { ...x, issuer: e.target.value || undefined } : x,
                  ),
                }))
              }
            />
            <input
              placeholder="Expiration (YYYY-MM)"
              className={INPUT_CLASS}
              value={cred.expirationDate ?? ''}
              onChange={(e) =>
                setProfile((p) => ({
                  ...p,
                  credentials: p.credentials.map((x, i) =>
                    i === idx ? { ...x, expirationDate: e.target.value || undefined } : x,
                  ),
                }))
              }
            />
            <button
              type="button"
              onClick={() =>
                setProfile((p) => ({
                  ...p,
                  credentials: p.credentials.filter((_, i) => i !== idx),
                }))
              }
              className="rounded border border-slate-300 px-2 py-1 text-xs text-rose-700 hover:bg-rose-50 dark:border-slate-700 dark:text-rose-300"
            >
              Remove
            </button>
          </div>
        ))}
      </section>

      {/* Projects & Languages */}
      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">Projects ({profile.projects.length})</h3>
          <button
            type="button"
            onClick={addProject}
            className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            + Add Project
          </button>
        </div>
        {profile.projects.map((proj, idx) => (
          <div
            key={proj.id}
            className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-2 dark:border-slate-800"
          >
            <input
              placeholder="Project Name *"
              className={INPUT_CLASS}
              value={proj.name}
              onChange={(e) =>
                setProfile((p) => ({
                  ...p,
                  projects: p.projects.map((x, i) =>
                    i === idx ? { ...x, name: e.target.value } : x,
                  ),
                }))
              }
            />
            <input
              type="url"
              placeholder="Project URL (https://...)"
              className={INPUT_CLASS}
              value={proj.url ?? ''}
              onChange={(e) =>
                setProfile((p) => ({
                  ...p,
                  projects: p.projects.map((x, i) =>
                    i === idx ? { ...x, url: e.target.value || undefined } : x,
                  ),
                }))
              }
            />
            <textarea
              rows={2}
              placeholder="Description"
              className={`${INPUT_CLASS} sm:col-span-2`}
              value={proj.description ?? ''}
              onChange={(e) =>
                setProfile((p) => ({
                  ...p,
                  projects: p.projects.map((x, i) =>
                    i === idx ? { ...x, description: e.target.value || undefined } : x,
                  ),
                }))
              }
            />
            <button
              type="button"
              onClick={() =>
                setProfile((p) => ({ ...p, projects: p.projects.filter((_, i) => i !== idx) }))
              }
              className="justify-self-end text-xs text-rose-700 underline sm:col-span-2 dark:text-rose-300"
            >
              Remove Project
            </button>
          </div>
        ))}
      </section>

      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">Languages ({profile.languages.length})</h3>
          <button
            type="button"
            onClick={addLanguage}
            className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            + Add Language
          </button>
        </div>
        {profile.languages.map((lang, idx) => (
          <div key={lang.id} className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <input
              placeholder="Language *"
              className={INPUT_CLASS}
              value={lang.language}
              onChange={(e) =>
                setProfile((p) => ({
                  ...p,
                  languages: p.languages.map((x, i) =>
                    i === idx ? { ...x, language: e.target.value } : x,
                  ),
                }))
              }
            />
            <select
              aria-label="Language proficiency"
              className={INPUT_CLASS}
              value={lang.proficiency}
              onChange={(e) =>
                setProfile((p) => ({
                  ...p,
                  languages: p.languages.map((x, i) =>
                    i === idx
                      ? { ...x, proficiency: e.target.value as LanguageItem['proficiency'] }
                      : x,
                  ),
                }))
              }
            >
              <option value="basic">Basic</option>
              <option value="conversational">Conversational</option>
              <option value="professional">Professional</option>
              <option value="fluent">Fluent</option>
              <option value="native">Native</option>
            </select>
            <button
              type="button"
              onClick={() =>
                setProfile((p) => ({ ...p, languages: p.languages.filter((_, i) => i !== idx) }))
              }
              className="rounded border border-slate-300 px-2 py-1 text-xs text-rose-700 hover:bg-rose-50 dark:border-slate-700 dark:text-rose-300"
            >
              Remove
            </button>
          </div>
        ))}
      </section>

      <div>
        <label htmlFor="profile-achievements" className="mb-1 block text-sm font-semibold">
          Professional Achievements (one per line)
        </label>
        <textarea
          id="profile-achievements"
          rows={3}
          className={INPUT_CLASS}
          value={achievementsText}
          onChange={(e) => setAchievementsText(e.target.value)}
        />
      </div>

      {/* User-defined Custom Profile Fields */}
      <section className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <h3 className="text-sm font-semibold">Custom Profile Fields</h3>
            <InfoHint label="About Custom Profile Fields">
              Store extra factual details used across your industry (for example: NPI Number, Bar
              Number, ORCID, Graduation Term, or Security Badge ID). Stored encrypted locally.
            </InfoHint>
          </div>
          <button
            type="button"
            onClick={() =>
              setCustomFieldRows((rows) => [
                ...rows,
                { id: `cf_${crypto.randomUUID().slice(0, 8)}`, key: '', value: '' },
              ])
            }
            className="jf-btn-secondary px-2.5 py-1 text-xs"
          >
            + Add Field
          </button>
        </div>

        {customFieldRows.length === 0 ? (
          <p className="jf-muted text-xs">
            No custom fields added yet. Add industry-specific identifiers or facts as needed.
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {customFieldRows.map((row) => (
              <div key={row.id} className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1.5fr_auto]">
                <input
                  aria-label="Custom field label"
                  placeholder="Label (e.g. ORCID, NPI, Bar #)"
                  className={INPUT_CLASS}
                  value={row.key}
                  onChange={(e) =>
                    setCustomFieldRows((rows) =>
                      rows.map((r) => (r.id === row.id ? { ...r, key: e.target.value } : r)),
                    )
                  }
                />
                <input
                  aria-label="Custom field value"
                  placeholder="Value"
                  className={INPUT_CLASS}
                  value={row.value}
                  onChange={(e) =>
                    setCustomFieldRows((rows) =>
                      rows.map((r) => (r.id === row.id ? { ...r, value: e.target.value } : r)),
                    )
                  }
                />
                <button
                  type="button"
                  onClick={() => setCustomFieldRows((rows) => rows.filter((r) => r.id !== row.id))}
                  className="rounded border border-slate-300 px-2.5 py-1 text-xs text-rose-700 hover:bg-rose-50 dark:border-slate-700 dark:text-rose-300"
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {showSyncModal && (
        <ResumeToProfileSyncModal
          onClose={() => setShowSyncModal(false)}
          onMerged={(updated, summaryText) => {
            setShowSyncModal(false);
            setProfile(updated);
            setHighlightsTextById(
              Object.fromEntries(
                updated.experience.map((exp) => [exp.id, exp.highlights.join('\n')]),
              ),
            );
            setAchievementsText(updated.achievements.join('\n'));
            setCustomFieldRows(
              Object.entries(updated.customFields ?? {}).map(([key, value], idx) => ({
                id: `cf_${idx}_${key}`,
                key,
                value,
              })),
            );
            setStatusMessage({ kind: 'ok', text: summaryText });
            onSyncedFromResume?.(updated);
          }}
        />
      )}
    </form>
  );
}
