import type { DrillMode, DrillNextResponse, SubmitResponse } from '@shared/types';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, errorMessage } from '../api';
import { EmptyState, Skeleton } from '../components/Common';
import { ArrowLeftIcon, ArrowRightIcon, CheckIcon, SparkIcon, XIcon } from '../components/Icons';
import { Markdown } from '../components/Markdown';
import { useToast } from '../components/Toast';
import { navigate, relativeTime, stageLabel, typeLabel } from '../utils';

type Phase = 'loading' | 'question' | 'feedback' | 'caught-up' | 'error';

export function DrillPage({ search }: { search: string }) {
  const toast = useToast();
  const query = useMemo(() => new URLSearchParams(search), [search]);
  const domain = query.get('domain') ?? undefined;
  const mode = (query.get('mode') as DrillMode | null) ?? undefined;
  const atomId = query.get('atomId') ?? undefined;
  const clinicOnly = query.get('clinic') === '1';

  const [phase, setPhase] = useState<Phase>('loading');
  const [payload, setPayload] = useState<DrillNextResponse | null>(null);
  const [result, setResult] = useState<SubmitResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [answer, setAnswer] = useState('');
  const [hintOpen, setHintOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [answered, setAnswered] = useState(0);
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const answerRef = useRef(answer);
  answerRef.current = answer;

  const loadNext = useCallback(async () => {
    setPhase('loading');
    setError(null);
    setResult(null);
    setAnswer('');
    setHintOpen(false);
    try {
      const response = await api.drillNext({
        domain,
        mode,
        atomId,
        clinicOnly: clinicOnly || undefined,
      });
      setPayload(response);
      setStartedAt(Date.now());
      setPhase(response.caughtUp ? 'caught-up' : 'question');
    } catch (caught) {
      setError(errorMessage(caught));
      setPhase('error');
    }
  }, [domain, mode, atomId, clinicOnly]);

  useEffect(() => {
    void loadNext();
  }, [loadNext]);

  const submit = useCallback(
    async (value: string, options?: { didNotKnow?: boolean; selfReportedGuess?: boolean }) => {
      if (!payload?.atom || !payload.question || submitting) return;
      setSubmitting(true);
      try {
        const response = await api.drillSubmit({
          atomId: payload.atom.id,
          questionId: payload.question.id,
          answer: value,
          responseMs: Date.now() - startedAt,
          usedHint: hintOpen,
          didNotKnow: options?.didNotKnow ?? false,
          selfReportedGuess: options?.selfReportedGuess ?? false,
        });
        setResult(response);
        setPhase('feedback');
        setAnswered((current) => current + 1);
        if (response.correct) {
          toast.push(`정답이에요. +${response.xpGained} XP`, 'success');
        } else {
          toast.push(response.feedbackTitle, 'danger');
        }
      } catch (caught) {
        toast.push(errorMessage(caught), 'danger');
      } finally {
        setSubmitting(false);
      }
    },
    [payload, submitting, startedAt, hintOpen, toast]
  );

  const skipAsMastered = useCallback(async () => {
    if (!payload?.atom) return;
    try {
      await api.drillOverride({ atomId: payload.atom.id, action: 'easy-mastered' });
      toast.push('이미 숙달한 개념으로 표시했어요. 다음에 여유 있을 때 다시 확인해요.', 'success');
      setAnswered((current) => current + 1);
      await loadNext();
    } catch (caught) {
      toast.push(errorMessage(caught), 'danger');
    }
  }, [payload, toast, loadNext]);

  // Keyboard shortcuts for the question phase.
  useEffect(() => {
    if (phase !== 'question' || !payload?.question) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        target?.tagName === 'TEXTAREA' || target?.tagName === 'INPUT' || target?.isContentEditable;
      if (event.key === 'Escape') {
        navigate('/');
        return;
      }
      if (event.key === '0' && !typing) {
        event.preventDefault();
        void submit('', { didNotKnow: true });
        return;
      }
      if ((event.key === 'h' || event.key === 'H') && !typing) {
        event.preventDefault();
        setHintOpen((current) => !current);
        return;
      }
      if (payload.question?.type === 'mcq5' && !typing && /^[1-5]$/.test(event.key)) {
        event.preventDefault();
        const choice = payload.question.choices?.find((item) => item.key === event.key);
        if (choice) void submit(choice.key);
        return;
      }
      if (
        event.key === 'Enter' &&
        (event.metaKey || event.ctrlKey) &&
        payload.question?.type !== 'mcq5'
      ) {
        event.preventDefault();
        void submit(answerRef.current);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, payload, submit]);

  // Feedback phase: Enter continues, S marks mastered.
  useEffect(() => {
    if (phase !== 'feedback') return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.tagName === 'TEXTAREA' || target?.tagName === 'INPUT') return;
      if (event.key === 'Enter') {
        event.preventDefault();
        void loadNext();
      }
      if (event.key === 's' || event.key === 'S') {
        event.preventDefault();
        void skipAsMastered();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, loadNext, skipAsMastered]);

  if (phase === 'loading') {
    return (
      <div className="page drill-page">
        <div className="drill-topbar">
          <button
            type="button"
            className="icon-btn"
            onClick={() => navigate('/')}
            aria-label="나가기"
          >
            <ArrowLeftIcon />
          </button>
          <span className="drill-loading-label">다음 문제를 준비하고 있어요…</span>
        </div>
        <div className="card drill-card">
          <Skeleton rows={5} />
        </div>
      </div>
    );
  }

  if (phase === 'error') {
    return (
      <div className="page drill-page">
        <div className="card">
          <EmptyState
            title="문제를 불러오지 못했어요"
            description={error ?? '잠시 후 다시 시도해 주세요.'}
            action={
              <div className="row gap">
                <button type="button" className="btn btn-primary" onClick={() => void loadNext()}>
                  다시 시도
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => navigate('/')}>
                  홈으로
                </button>
              </div>
            }
          />
        </div>
      </div>
    );
  }

  if (phase === 'caught-up' || !payload) {
    return (
      <div className="page drill-page">
        <div className="card celebration-card">
          <div className="celebration-mark">
            <CheckIcon width={30} height={30} />
          </div>
          <h1>오늘 큐를 모두 비웠어요</h1>
          <p>{payload?.reason ?? '내일 다시 복습할 개념을 준비해 둘게요.'}</p>
          <div className="row gap">
            <button type="button" className="btn btn-primary" onClick={() => navigate('/clinic')}>
              취약 클리닉 보기
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => navigate('/kb')}>
              지식 백과 둘러보기
            </button>
          </div>
        </div>
      </div>
    );
  }

  const { atom, question } = payload;
  if (!atom || !question) {
    return (
      <div className="page drill-page">
        <div className="card">
          <EmptyState
            title="이 개념의 문제를 만들지 못했어요"
            description="지식 카드에 루브릭이 부족할 수 있어요. 다른 개념으로 이동해 볼까요?"
            action={
              <button type="button" className="btn btn-primary" onClick={() => navigate('/kb')}>
                지식 백과로 이동
              </button>
            }
          />
        </div>
      </div>
    );
  }

  const total = Math.max(
    answered + (payload.stats?.dueCount ?? 0) + (payload.stats?.newCount ?? 0),
    1
  );
  const progress = Math.min(100, Math.round((answered / total) * 100));

  if (phase === 'feedback' && result) {
    const tutorSessionId = result.tutorSessionId;
    return (
      <div className="page drill-page">
        <div className="drill-topbar">
          <button
            type="button"
            className="icon-btn"
            onClick={() => navigate('/')}
            aria-label="나가기"
          >
            <ArrowLeftIcon />
          </button>
          <div className="drill-progress" aria-hidden>
            <span style={{ width: `${progress}%` }} />
          </div>
          <span className="drill-count">
            {answered}문제 ·{' '}
            {Math.round((result.scorePercent ?? (result.correct ? 100 : 0)) / 10) * 10}점
          </span>
        </div>

        <div className={`card feedback-card ${result.correct ? 'is-correct' : 'is-wrong'}`}>
          <div className="feedback-head">
            <div className={`feedback-badge ${result.correct ? 'success' : 'danger'}`}>
              {result.correct ? (
                <CheckIcon width={22} height={22} />
              ) : (
                <XIcon width={22} height={22} />
              )}
            </div>
            <div>
              <h1>{result.feedbackTitle}</h1>
              <p className="feedback-sub">
                {atom.title} · {typeLabel(question.type)} · Stage {result.masteryStage} · +
                {result.xpGained} XP
              </p>
            </div>
          </div>

          {result.criteriaResults && result.criteriaResults.length > 0 && (
            <div className="criteria-list">
              {result.criteriaResults.map((criterion) => (
                <div key={criterion.criterion} className={`criteria-row tone-${criterion.status}`}>
                  <span className="criteria-mark">
                    {criterion.status === 'met' ? '✓' : criterion.status === 'partial' ? '△' : '✕'}
                  </span>
                  <div>
                    <strong>{criterion.criterion}</strong>
                    <span>{criterion.evidence}</span>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="answer-compare">
            <div>
              <span className="label">내 답안</span>
              <p>
                {question.type === 'mcq5'
                  ? `선택 ${result.correctAnswer === question.correctAnswer ? '' : ''}${answer || '(모르겠어요)'}`
                  : answer || '(모르겠어요)'}
              </p>
            </div>
            <div>
              <span className="label">정답</span>
              <p>{result.correctAnswer}</p>
            </div>
          </div>

          <div className="feedback-body">
            <Markdown>{result.feedbackMd}</Markdown>
            {result.explanationMd && (
              <details className="explanation">
                <summary>해설 더 보기</summary>
                <Markdown>{result.explanationMd}</Markdown>
              </details>
            )}
          </div>

          {result.detectedMisconceptions.length > 0 && (
            <div className="misconception-callout">
              <strong>지금 고칠 혼동 지점</strong>
              <ul>
                {result.detectedMisconceptions.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="feedback-meta">
            <span>다음 복습: {relativeTime(result.nextDueAt)}</span>
            <span>현재 단계: {stageLabel(result.masteryStage)}</span>
            {result.isLeech && <span className="warn">취약 개념으로 분류됐어요</span>}
            {result.isMastered && <span className="success">숙달 완료</span>}
          </div>

          <div className="feedback-actions">
            {tutorSessionId ? (
              <button
                type="button"
                className="btn btn-primary btn-lg"
                onClick={() => navigate(`/tutor/${encodeURIComponent(tutorSessionId)}`)}
              >
                <SparkIcon width={18} height={18} /> AI 튜터와 이해 확인하기
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-lg"
                onClick={() => void loadNext()}
              >
                다음 문제 <ArrowRightIcon width={18} height={18} />
              </button>
            )}
            <button type="button" className="btn btn-ghost" onClick={() => void loadNext()}>
              다음 문제
            </button>
            {result.correct && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => void skipAsMastered()}
              >
                이미 완벽히 알아요
              </button>
            )}
          </div>
          <p className="key-hint">
            <kbd>Enter</kbd> 다음 문제 · <kbd>S</kbd> 완벽히 알아요 · <kbd>Esc</kbd> 나가기
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="page drill-page">
      <div className="drill-topbar">
        <button
          type="button"
          className="icon-btn"
          onClick={() => navigate('/')}
          aria-label="나가기"
        >
          <ArrowLeftIcon />
        </button>
        <div className="drill-progress" aria-label={`진행 ${progress}%`}>
          <span style={{ width: `${progress}%` }} />
        </div>
        <span className="drill-count">
          {answered} / {Math.max(total, answered)} · {stageLabel(question.stage)}
        </span>
        <button
          type="button"
          className={`btn btn-ghost btn-sm ${hintOpen ? 'is-active' : ''}`}
          onClick={() => setHintOpen((current) => !current)}
        >
          힌트 <kbd>H</kbd>
        </button>
      </div>

      <div className="drill-meta">
        <span className="breadcrumb">
          {atom.domain.split('-').slice(1).join(' ')} › {atom.subdomain.replaceAll('-', ' ')}
        </span>
        <span className={`pill ${atom.isLeech ? 'pill-danger' : 'pill-accent'}`}>
          {atom.isLeech ? '취약 개념' : stageLabel(question.stage)}
        </span>
        {payload.reason && <span className="drill-reason">{payload.reason}</span>}
      </div>

      <div className="card drill-card">
        <div className="question-head">
          <h1>{atom.title}</h1>
          <span className="tag">{typeLabel(question.type)}</span>
        </div>

        <div className="question-stem">
          <Markdown>{question.stem}</Markdown>
        </div>

        {question.codeSnippet && (
          <pre className="code-block">
            <code>{question.codeSnippet}</code>
          </pre>
        )}

        {hintOpen && (
          <div className="hint-box">
            <strong>힌트</strong>
            <p>{question.hint || atom.elevatorPitch}</p>
          </div>
        )}

        {question.type === 'mcq5' && question.choices ? (
          <fieldset className="choice-list" aria-label="선택지">
            <legend className="sr-only">선택지</legend>
            {question.choices.map((choice, index) => (
              <button
                key={choice.key}
                type="button"
                className="choice"
                disabled={submitting}
                onClick={() => void submit(choice.key)}
              >
                <span className="choice-key">{index + 1}</span>
                <span className="choice-text">{choice.text}</span>
              </button>
            ))}
          </fieldset>
        ) : (
          <div className="answer-box">
            <textarea
              value={answer}
              onChange={(event) => setAnswer(event.target.value)}
              placeholder="내 말로 핵심 원리를 적어 보세요. 3~5문장을 권장해요."
              rows={6}
              disabled={submitting}
            />
            <div className="answer-box-foot">
              <span className="key-hint">
                <kbd>Ctrl</kbd> + <kbd>Enter</kbd> 제출 · {answer.length}자
              </span>
              <button
                type="button"
                className="btn btn-primary"
                disabled={submitting}
                onClick={() => void submit(answer)}
              >
                {submitting ? '채점하고 있어요…' : '답안 제출하기'}
              </button>
            </div>
          </div>
        )}

        <div className="drill-footer">
          <button
            type="button"
            className="btn btn-ghost"
            disabled={submitting}
            onClick={() => void submit('', { didNotKnow: true })}
          >
            <kbd>0</kbd> 모르겠어요, 바로 배우기
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={submitting}
            onClick={() => void skipAsMastered()}
          >
            이미 완벽히 알아요
          </button>
        </div>

        {submitting && (
          <output className="inline-loading">
            <span className="spinner" /> 답안을 읽고 체크포인트별로 진단하는 중이에요…
          </output>
        )}
      </div>

      <p className="key-hint drill-shortcuts">
        {question.type === 'mcq5' ? (
          <>
            <kbd>1</kbd>~<kbd>5</kbd> 선택 ·{' '}
          </>
        ) : (
          <>
            <kbd>Ctrl</kbd>+<kbd>Enter</kbd> 제출 ·{' '}
          </>
        )}
        <kbd>0</kbd> 모르겠어요 · <kbd>H</kbd> 힌트 · <kbd>Esc</kbd> 나가기
      </p>
    </div>
  );
}
