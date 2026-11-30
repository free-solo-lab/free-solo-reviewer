import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { CodeQuestion } from '../shared/code-questions';
import type { Evidence } from '../shared/model';
import { api } from './api';

/** Questions about the code of a review; refreshed while Codex is still answering one. */
export function useCodeQuestions(sessionId: string | undefined) {
  const client = useQueryClient();
  const key = ['code-questions', sessionId];
  const query = useQuery({
    queryKey: key,
    enabled: !!sessionId,
    queryFn: () => api<CodeQuestion[]>(`/sessions/${sessionId}/questions`),
    refetchInterval: (current) =>
      current.state.data?.some((item) => item.state === 'running') ? 2000 : false,
  });
  const ask = async (input: { snapshotId: string; evidence: Evidence; question: string }) => {
    const question = await api<CodeQuestion>(`/sessions/${sessionId}/questions`, 'POST', input);
    client.setQueryData<CodeQuestion[]>(key, (previous = []) => [...previous, question]);
    return question;
  };
  const remove = async (id: string) => {
    await api(`/sessions/${sessionId}/questions/${id}`, 'DELETE', {});
    client.setQueryData<CodeQuestion[]>(key, (previous = []) =>
      previous.filter((item) => item.id !== id),
    );
  };
  return { questions: query.data ?? [], ask, remove };
}
