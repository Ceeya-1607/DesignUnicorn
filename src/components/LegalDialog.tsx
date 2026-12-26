import { Dialog } from './ui';

export type LegalDocKind = 'privacy' | 'terms' | null;

export function LegalDialog({
  kind,
  onClose,
}: {
  kind: LegalDocKind;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={Boolean(kind)}
      onOpenChange={(open) => !open && onClose()}
      title={kind === 'privacy' ? 'Privacy Policy' : 'Terms of Service'}
      widthClass="max-w-2xl"
    >
      {kind === 'privacy' ? (
        <div className="flex flex-col gap-4 text-[15px] leading-relaxed text-[var(--text-secondary)]">
          <p>
            DesignUnicorn stores your projects, uploaded source text, Design Bibles, extracted rules, audit runs, findings, improvement records, and preferences in your authenticated Firebase Firestore workspace. Access is scoped strictly to your verified Google account ID.
          </p>
          <p>
            Uploaded ZIP archives are parsed in server memory solely as static text. Files are never executed on the host, and binaries, dependencies, and git directories are skipped.
          </p>
          <p>
            Deterministic audits run without sending code to external AI models. Optional on-demand AI actions send only the selected excerpt and official Design Bible context to the configured server-side model with stateful storage disabled.
          </p>
          <p>
            You may delete any project or Design Bible at any time directly inside the app, which removes its associated files, audits, findings, and rules.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-4 text-[15px] leading-relaxed text-[var(--text-secondary)]">
          <p>
            DesignUnicorn provides automated static design checks, rule management, and optional on-demand AI design recommendations to support quality assurance workflows.
          </p>
          <p>
            You retain full ownership of all uploaded source code, Design Bibles, and exported improvement instructions. You are responsible for reviewing proposed changes and verifying code before deploying it.
          </p>
          <p>
            Automated accessibility and deterministic checks assist review and do not guarantee complete legal or WCAG conformance. Visual checks requiring a rendered browser remain marked Unable to verify unless executed in an isolated browser environment.
          </p>
          <p>
            Only upload source code and repositories you have permission to inspect.
          </p>
        </div>
      )}
    </Dialog>
  );
}
