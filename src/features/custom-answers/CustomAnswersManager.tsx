import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  getAllCustomAnswers,
  removeCustomAnswer,
  upsertCustomAnswer,
} from '../../application/autofill-service';
import type { CustomAnswer } from '../../domain/autofill/schemas';

const INPUT_CLASS = 'jf-input text-sm';

export function CustomAnswersManager() {
  const [answers, setAnswers] = useState<CustomAnswer[]>([]);
  const [question, setQuestion] = useState('');
  const [aliases, setAliases] = useState('');
  const [category, setCategory] = useState<CustomAnswer['category']>('other');
  const [answerText, setAnswerText] = useState('');
  const [requiresConfirmation, setRequiresConfirmation] = useState(true);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await getAllCustomAnswers();
    if (res.ok) setAnswers(res.data);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setFeedback(null);
    const res = await upsertCustomAnswer({
      id: `ans_${crypto.randomUUID().slice(0, 10)}`,
      canonicalQuestion: question,
      questionAliases: aliases
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      category,
      answerText,
      requiresConfirmation,
    });
    if (res.ok) {
      setQuestion('');
      setAliases('');
      setAnswerText('');
      await load();
      setFeedback({ kind: 'ok', text: 'Custom answer saved and encrypted locally.' });
    } else {
      setFeedback({ kind: 'error', text: res.error });
    }
  };

  const handleDelete = async (id: string): Promise<void> => {
    const res = await removeCustomAnswer(id);
    if (res.ok) {
      await load();
      setFeedback({ kind: 'ok', text: 'Custom answer deleted.' });
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">Reusable Custom Answers</h2>
        <p className="jf-muted mt-0.5 text-sm">
          Store verified answers for common application questions (relocation, notice period,
          motivation). Matched automatically during Autofill preview.
        </p>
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

      <form onSubmit={(e) => void handleCreate(e)} className="jf-group-padded flex flex-col gap-3">
        <h3 className="text-sm font-semibold">Add Custom Answer</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <input
            aria-label="Canonical question"
            placeholder="Question (e.g. What is your notice period?)"
            className={`${INPUT_CLASS} sm:col-span-2`}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
          />
          <select
            aria-label="Category"
            className={INPUT_CLASS}
            value={category}
            onChange={(e) => setCategory(e.target.value as CustomAnswer['category'])}
          >
            <option value="availability">Availability</option>
            <option value="relocation">Relocation</option>
            <option value="salary">Salary</option>
            <option value="work_authorization">Work Authorization</option>
            <option value="experience">Experience</option>
            <option value="motivation">Motivation</option>
            <option value="other">Other</option>
          </select>
        </div>
        <input
          aria-label="Question aliases"
          placeholder="Alternative phrasings (comma-separated, optional)"
          className={INPUT_CLASS}
          value={aliases}
          onChange={(e) => setAliases(e.target.value)}
        />
        <textarea
          aria-label="Answer text"
          rows={3}
          placeholder="Your verified reusable answer..."
          className={INPUT_CLASS}
          value={answerText}
          onChange={(e) => setAnswerText(e.target.value)}
        />
        <label className="flex items-center gap-2 text-xs">
          <input
            type="checkbox"
            checked={requiresConfirmation}
            onChange={(e) => setRequiresConfirmation(e.target.checked)}
          />
          Require explicit checkbox approval before autofilling this answer
        </label>
        <button type="submit" className="jf-btn-primary self-start px-3.5 py-2 text-xs">
          Save Custom Answer
        </button>
      </form>

      <section className="flex flex-col gap-2.5">
        <h3 className="text-sm font-semibold">Saved Answers ({answers.length})</h3>
        {answers.length === 0 ? (
          <div className="jf-group-padded jf-muted py-6 text-center text-xs">
            No custom answers saved yet.
          </div>
        ) : (
          <div className="jf-group divide-y jf-divider">
            {answers.map((item) => (
              <div
                key={item.id}
                className="flex items-start justify-between gap-3 px-4 py-3 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">{item.canonicalQuestion}</div>
                  <p className="jf-muted mt-1 whitespace-pre-wrap">{item.answerText}</p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleDelete(item.id)}
                  className="shrink-0 text-xs font-medium text-rose-600 hover:underline dark:text-rose-400"
                >
                  Delete
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
