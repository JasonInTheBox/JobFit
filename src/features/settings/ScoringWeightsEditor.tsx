import { useEffect, useState, type FormEvent } from 'react';
import {
  DEFAULT_SCORING_WEIGHTS,
  DEFAULT_SEMANTIC_CONFIG,
  getScoringWeights,
  getSemanticConfig,
  resetJobFitScoringSettings,
  saveJobFitScoringSettings,
  type ScoringWeights,
  type SemanticMatchingConfig,
} from '../../application/job-fit-service';
import { InfoHint } from '../../components/InfoHint';

const WEIGHT_FIELDS: Array<{ key: keyof ScoringWeights; label: string; hint: string }> = [
  {
    key: 'required_skills',
    label: 'Required Skills',
    hint: 'Core technical, clinical, or domain skills stated as required.',
  },
  {
    key: 'experience_responsibilities',
    label: 'Experience & Responsibilities',
    hint: 'Years of experience and role responsibility alignment.',
  },
  {
    key: 'preferred_qualifications',
    label: 'Preferred Qualifications',
    hint: 'Nice-to-have skills, bonus experience, or preferred credentials.',
  },
  {
    key: 'education_certifications',
    label: 'Education & Certifications',
    hint: 'Degree hierarchy, active professional licenses, and certifications.',
  },
  {
    key: 'other_required',
    label: 'Other Required Qualifications',
    hint: 'Additional explicit mandatory requirements outside the categories above.',
  },
];

export function ScoringWeightsEditor() {
  const [weights, setWeights] = useState<ScoringWeights>(DEFAULT_SCORING_WEIGHTS);
  const [semantic, setSemantic] = useState<SemanticMatchingConfig>(DEFAULT_SEMANTIC_CONFIG);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.all([getScoringWeights(), getSemanticConfig()]).then(([loadedW, loadedS]) => {
      if (!active) return;
      setWeights(loadedW);
      setSemantic(loadedS);
    });
    return () => {
      active = false;
    };
  }, []);

  const total =
    weights.required_skills +
    weights.experience_responsibilities +
    weights.preferred_qualifications +
    weights.education_certifications +
    weights.other_required;

  const handleSave = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setFeedback(null);
    if (total !== 100) {
      setFeedback({
        kind: 'error',
        text: `Weights must sum to 100% (currently ${total}%).`,
      });
      return;
    }
    setSaving(true);
    const res = await saveJobFitScoringSettings(weights, semantic);
    setSaving(false);
    if (res.ok) {
      setWeights(res.data.scoringWeights);
      setSemantic(res.data.semanticConfig);
      setFeedback({
        kind: 'ok',
        text: 'Scoring weights and local hybrid matching settings saved.',
      });
    } else {
      setFeedback({ kind: 'error', text: res.error });
    }
  };

  const handleReset = async (): Promise<void> => {
    setSaving(true);
    const defaults = await resetJobFitScoringSettings();
    setSaving(false);
    setWeights(defaults.scoringWeights);
    setSemantic(defaults.semanticConfig);
    setFeedback({ kind: 'ok', text: 'Reset scoring weights and semantic thresholds to defaults.' });
  };

  return (
    <form onSubmit={(e) => void handleSave(e)} className="flex max-w-2xl flex-col gap-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-1.5">
            <h2 className="text-lg font-semibold tracking-tight">Scoring Weights</h2>
            <InfoHint label="About scoring weights">
              Provisional defaults controlling how Resume Fit and Candidate Fit weight each
              category. Categories absent from a posting redistribute proportionally.
            </InfoHint>
          </div>
          <p className="jf-muted mt-0.5 text-sm">
            Customize category weights (must total 100%) and local matching sensitivity.
          </p>
        </div>
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleReset()}
          className="jf-btn-secondary shrink-0 px-3 py-1.5 text-xs"
        >
          Reset Defaults
        </button>
      </div>

      {feedback && (
        <div
          role={feedback.kind === 'error' ? 'alert' : 'status'}
          className={`rounded-xl px-3.5 py-2.5 text-xs ${
            feedback.kind === 'ok'
              ? 'bg-emerald-500/12 text-emerald-800 dark:text-emerald-300'
              : 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Compact macOS Inspector Rows (Q1) */}
      <div className="jf-group divide-y jf-divider">
        {WEIGHT_FIELDS.map((field) => (
          <div
            key={field.key}
            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
          >
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              <label htmlFor={`weight-${field.key}`} className="text-sm font-medium">
                {field.label}
              </label>
              <InfoHint label={`About ${field.label}`}>{field.hint}</InfoHint>
            </div>
            <div className="flex items-center gap-2">
              <input
                id={`weight-${field.key}`}
                type="number"
                min={0}
                max={100}
                step={1}
                value={weights[field.key]}
                onChange={(e) =>
                  setWeights((prev) => ({
                    ...prev,
                    [field.key]: Math.max(
                      0,
                      Math.min(100, Math.round(Number(e.target.value) || 0)),
                    ),
                  }))
                }
                className="jf-input w-20 py-1.5 text-right text-sm tabular-nums"
              />
              <span className="jf-muted text-xs">%</span>
            </div>
          </div>
        ))}
      </div>

      {/* Transferable Sibling Skill Credit (0.5x Partial) */}
      <section className="jf-group-padded flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <h3 className="text-sm font-semibold">Transferable Sibling Partial Credit (0.5×)</h3>
            <InfoHint label="About transferable sibling matching">
              Awards transparent partial credit (never full credit) when you have verified
              experience in a same-family tool—for example React for Angular, PyTorch for
              TensorFlow, or AWS for GCP. Never applies to regulated licenses (RN, CPA, PMP) or
              distinct programming languages.
            </InfoHint>
          </div>
          <p className="jf-muted mt-0.5 text-xs">
            Credit closely related same-category tools as partial matches instead of zero.
          </p>
        </div>
        <label className="flex shrink-0 cursor-pointer items-center gap-2 text-xs font-medium">
          <input
            type="checkbox"
            checked={semantic.allowTransferableSkills}
            onChange={(e) =>
              setSemantic((prev) => ({ ...prev, allowTransferableSkills: e.target.checked }))
            }
          />
          <span>Enabled</span>
        </label>
      </section>

      {/* Level 2 Local Semantic / Hybrid Retrieval */}
      <section className="jf-group-padded flex flex-col gap-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <h3 className="text-sm font-semibold">Local Hybrid Matching (Offline)</h3>
            <InfoHint label="About local hybrid matching">
              Runs 100% offline with zero API calls. Matches narrative job responsibilities against
              cached resume/profile evidence using BM25+ and local embeddings (yields at most
              partial support; never overrides strict skill or credential checks).
            </InfoHint>
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
            <input
              type="checkbox"
              checked={semantic.enabled}
              onChange={(e) => setSemantic((prev) => ({ ...prev, enabled: e.target.checked }))}
            />
            <span>Enabled</span>
          </label>
        </div>

        {semantic.enabled && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-xs">
              <span className="flex items-center justify-between font-medium">
                <span className="flex items-center gap-1">
                  Partial-Support Threshold
                  <InfoHint label="Partial-support threshold">
                    Higher = stricter narrative matching; lower = more partial matches surfaced.
                  </InfoHint>
                </span>
                <span className="tabular-nums">
                  {Math.round(semantic.partialSupportThreshold * 100)}%
                </span>
              </span>
              <input
                type="range"
                min={0.25}
                max={0.8}
                step={0.05}
                value={semantic.partialSupportThreshold}
                onChange={(e) => {
                  const nextPartial = Number(e.target.value);
                  setSemantic((prev) => ({
                    ...prev,
                    partialSupportThreshold: nextPartial,
                    retrievalThreshold: Math.min(prev.retrievalThreshold, nextPartial),
                  }));
                }}
                className="jf-range w-full"
              />
            </label>

            <label className="flex flex-col gap-1.5 text-xs">
              <span className="flex items-center justify-between font-medium">
                <span className="flex items-center gap-1">
                  Excerpt Retrieval Threshold
                  <InfoHint label="Excerpt retrieval threshold">
                    Minimum hybrid similarity to attach candidate excerpts for review or Level 3 AI.
                  </InfoHint>
                </span>
                <span className="tabular-nums">
                  {Math.round(semantic.retrievalThreshold * 100)}%
                </span>
              </span>
              <input
                type="range"
                min={0.15}
                max={0.65}
                step={0.05}
                value={semantic.retrievalThreshold}
                onChange={(e) => {
                  const nextRetrieval = Number(e.target.value);
                  setSemantic((prev) => ({
                    ...prev,
                    retrievalThreshold: nextRetrieval,
                    partialSupportThreshold: Math.max(prev.partialSupportThreshold, nextRetrieval),
                  }));
                }}
                className="jf-range w-full"
              />
            </label>
          </div>
        )}
      </section>

      <div className="flex items-center justify-between">
        <div
          className={`text-sm font-semibold tabular-nums ${
            total === 100
              ? 'text-emerald-700 dark:text-emerald-400'
              : 'text-rose-700 dark:text-rose-400'
          }`}
        >
          Total: {total}% {total !== 100 ? '(must equal 100%)' : ''}
        </div>
        <button
          type="submit"
          disabled={saving || total !== 100}
          className="jf-btn-primary px-4 py-2 text-sm"
        >
          Save Scoring Settings
        </button>
      </div>
    </form>
  );
}
