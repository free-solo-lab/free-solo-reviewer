import type { CodeQuestion } from '../../shared/code-questions';
import { Markdown } from '../Markdown';
import { IconButton } from '../icons';
import { t } from '../../shared/i18n';

/**
 * A question to Codex under the code it is about, with the answer. It stays with the reviewer:
 * a comment or a task for Codex is written from it only on request.
 */
export function CodeQuestionCard({
  question,
  onComment,
  onTask,
  onAgain,
  onDelete,
  onCollapse,
}: {
  question: CodeQuestion;
  onComment?: () => void;
  onTask?: () => void;
  onAgain?: () => void;
  onDelete?: () => void;
  onCollapse?: () => void;
}) {
  const { startLine, endLine } = question.evidence;
  return (
    <article className="code-question-card" aria-label={t('Question to Codex')}>
      <div className="code-comment-heading">
        <strong>{t('Question to Codex')}</strong>
        <span>
          {startLine === endLine
            ? t('Line {0}', startLine)
            : t('Lines {0}–{1}', startLine, endLine)}
        </span>
        <small title={t('Not sent to GitHub or to the fixes')}>{t('Only for you')}</small>
        <div className="code-question-tools">
          {onCollapse && (
            <IconButton
              icon="chevronUp"
              label={t('Collapse to a mark on the margin')}
              onClick={onCollapse}
            />
          )}
          {onDelete && (
            <IconButton
              icon="trash"
              label={t('Delete question')}
              className="code-comment-delete"
              onClick={onDelete}
            />
          )}
        </div>
      </div>
      <p className="code-question-text">{question.question}</p>
      {question.state === 'running' ? (
        <p className="code-question-status" role="status">
          <span className="spinner" /> {t('Codex is reading the code…')}
        </p>
      ) : question.state === 'failed' ? (
        <p className="code-question-status failed" role="alert">
          {question.error}{' '}
          {onAgain && (
            <button className="text-button" onClick={onAgain}>
              {t('Ask again')}
            </button>
          )}
        </p>
      ) : (
        <div className="code-question-answer">
          <Markdown>{question.answer ?? ''}</Markdown>
        </div>
      )}
      {question.state === 'answered' && (onComment || onTask) && (
        <div className="code-question-actions">
          {onComment && (
            <button className="text-button" onClick={onComment}>
              {t('Write a comment')}
            </button>
          )}
          {onTask && (
            <button className="text-button" onClick={onTask}>
              {t('Task for Codex')}
            </button>
          )}
        </div>
      )}
    </article>
  );
}

/** The questions collapsed on a line, as one mark on its margin; a click opens them again. */
export function CodeQuestionMark({
  questions,
  onOpen,
}: {
  questions: CodeQuestion[];
  onOpen: () => void;
}) {
  if (!questions.length) return null;
  return (
    <IconButton
      icon="message"
      label={`${t('Question to Codex')}: ${questions.map((item) => item.question).join(' · ')}`}
      className="code-question-mark"
      // The line may be a part of the editor; the mark is never its text.
      contentEditable={false}
      onClick={(event) => {
        // A click on the line itself starts a comment.
        event.stopPropagation();
        onOpen();
      }}
    />
  );
}
