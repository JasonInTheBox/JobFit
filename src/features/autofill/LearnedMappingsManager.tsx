import { useCallback, useEffect, useState } from 'react';
import {
  getAllLearnedMappings,
  promoteLearnedMappingToGlobal,
  removeLearnedMapping,
} from '../../application/autofill-service';
import { canPromoteMappingToGlobal } from '../../domain/autofill/classifier';
import type { LearnedFieldMapping } from '../../domain/autofill/schemas';

export function LearnedMappingsManager() {
  const [mappings, setMappings] = useState<LearnedFieldMapping[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await getAllLearnedMappings();
    if (res.ok) setMappings(res.data);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleDelete = async (id: string): Promise<void> => {
    setError(null);
    const res = await removeLearnedMapping(id);
    if (res.ok) {
      await load();
      setNotice('Learned field mapping deleted.');
    } else {
      setError(res.error);
    }
  };

  const handlePromoteGlobal = async (mapping: LearnedFieldMapping): Promise<void> => {
    setError(null);
    const res = await promoteLearnedMappingToGlobal(mapping);
    if (res.ok) {
      await load();
      setNotice(
        `Promoted "${mapping.fieldSignature.normalizedLabel ?? mapping.fieldSignature.nameAttr ?? 'Field'}" to a global mapping.`,
      );
    } else {
      setError(res.error);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">
          Learned Field Mappings ({mappings.length})
        </h2>
        <p className="jf-muted mt-0.5 text-sm">
          Site-specific and global field mappings you taught JobFit during Autofill preview. Site
          corrections stay restricted to their origin unless you explicitly promote them to global.
        </p>
      </div>

      {notice && (
        <div
          role="status"
          className="rounded-xl bg-emerald-500/12 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-300"
        >
          {notice}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300"
        >
          {error}
        </div>
      )}

      {mappings.length === 0 ? (
        <div className="jf-group-padded jf-muted py-6 text-center text-xs">
          No learned mappings yet. When scanning an application form in the Side Panel, you can
          teach JobFit how to map unrecognized fields for that website.
        </div>
      ) : (
        <div className="jf-group divide-y jf-divider">
          {mappings.map((m) => {
            const promoCheck = canPromoteMappingToGlobal(m);
            return (
              <div
                key={m.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">
                    {m.fieldSignature.normalizedLabel ?? m.fieldSignature.nameAttr ?? 'Field'} →{' '}
                    <code className="rounded bg-[var(--jf-surface-subtle)] px-1.5 py-0.5">
                      {m.targetKey}
                    </code>
                  </div>
                  <div className="jf-muted mt-0.5 text-xs">
                    Scope: <strong>{m.scope}</strong>
                    {m.origin ? ` (${m.origin})` : ''}
                    {m.fieldSignature.nameAttr ? ` · name: ${m.fieldSignature.nameAttr}` : ''}
                    {m.fieldSignature.sectionHeading
                      ? ` · section: ${m.fieldSignature.sectionHeading}`
                      : ''}{' '}
                    · Confirmed {m.confirmedCount}x
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {m.scope === 'site' && (
                    <button
                      type="button"
                      disabled={!promoCheck.allowed}
                      title={promoCheck.reason}
                      onClick={() => void handlePromoteGlobal(m)}
                      className="jf-btn-secondary px-2.5 py-1 text-xs disabled:cursor-not-allowed"
                    >
                      Promote to Global
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleDelete(m.id)}
                    className="text-xs font-medium text-rose-600 hover:underline dark:text-rose-400"
                  >
                    Delete
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
