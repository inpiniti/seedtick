import type { AtomDetail, QuestionChoice, TutorSession } from '@shared/types';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, errorMessage } from '../api';
import { EmptyState, Skeleton } from '../components/Common';
import { ArrowLeftIcon, ArrowRightIcon, CheckIcon, SparkIcon } from '../components/Icons';
import { Markdown } from '../components/Markdown';
import { useToast } from '../components/Toast';
import { navigate } from '../utils';

type SessionView = TutorSession & { originalAnswer: string; atomDetail: AtomDetail | null };

type MicroCheck = Awaited<ReturnType<typeof api.tutorMicroCheck>>;

const GEARS: { id: 'analogy' | 'trace' | 'compare' | 'prereq'; label: string }[] = [
  { id: 'analogy', label: '더 쉬운 비유' },
  { id: 'trace', label: '한 줄씩 추적' },
  { id: 'compare', label: '비교표 보기' },
  { id: 'prereq', label: '선수 개념' },
];

const FSM_STEPS: { id: TutorSession['fsmState']; label: string }[] = [
  { id: 'DIAGNOSE', label: '진단' },
  { id: 'EXPLAIN', label: '설명' },
  { id: 'INTERACTIVE_QA', label: '질문' },
  { id: 'MICRO_CHECK', label: '확인' },
  { id: 'CONSOLIDATE', label: '정착' },
];

export function TutorPage({ sessionId }: { sessionId: string }) {
  const toast = useToast();
  const [session, setSession] = useState<SessionView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [microCheck, setMicroCheck] = useState<MicroCheck | null>(null);
  const [microLoading, setMicroLoading] = useState(false);
  const [microAnswer, setMicroAnswer] = useState('');
  const [microResult, setMicroResult] = useState<{
    passed: boolean;
    feedbackMd: string;
    nextDueAt: string | null;
  } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .tutorSession(sessionId)
      .then((response) => {
        if (!cancelled) {
          setSession(response);
          setError(null);
        }
      })
      .catch((caught) => {
        if (!cancelled) setError(errorMessage(caught));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: 새 메시지나 확인 결과가 생길 때마다 맨 아래로 스크롤한다.
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [session?.messages.length, microResult]);

  const send = async (gear?: string, text?: string) => {
    if (sending) return;
    const body = gear ? { gear } : { message: text ?? message };
    if (!gear && !(text ?? message).trim()) return;
    setSending(true);
    try {
      const response = await api.tutorMessage(sessionId, body);
      setSession(response);
      setMessage('');
    } catch (caught) {
      toast.push(errorMessage(caught), 'danger');
    } finally {
      setSending(false);
    }
  };

  const openMicroCheck = async () => {
    if (microLoading) return;
    setMicroLoading(true);
    try {
      const response = await api.tutorMicroCheck(sessionId);
      setMicroCheck(response);
      setMicroResult(null);
      setMicroAnswer('');
    } catch (caught) {
      toast.push(errorMessage(caught), 'danger');
    } finally {
      setMicroLoading(false);
    }
  };

  const submitMicro = async (value: string) => {
    if (!value.trim() && !microCheck?.question.choices) return;
    setMicroLoading(true);
    try {
      const response = await api.tutorMicroSubmit(sessionId, value);
      setSession(response.session);
      setMicroResult({
        passed: response.passed,
        feedbackMd: response.feedbackMd,
        nextDueAt: response.nextDueAt,
      });
      if (response.passed) {
        toast.push('확인 문제를 통과했어요. 10분 뒤 한 번 더 확인할게요.', 'success');
      } else {
        toast.push('아직 한 연결고리가 덜 붙었어요. 다시 짚어볼게요.', 'danger');
      }
    } catch (caught) {
      toast.push(errorMessage(caught), 'danger');
    } finally {
      setMicroLoading(false);
    }
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!event.altKey) return;
      const index = Number(event.key) - 1;
      const gear = GEARS[index];
      if (gear) {
        event.preventDefault();
        void send(gear.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const activeStep = useMemo(() => {
    if (!session) return 0;
    const index = FSM_STEPS.findIndex((step) => step.id === session.fsmState);
    return index >= 0 ? index : 0;
  }, [session]);

  if (loading) {
    return (
      <div className="page tutor-page">
        <div className="card">
          <Skeleton rows={6} />
        </div>
      </div>
    );
  }

  if (error || !session) {
    return (
      <div className="page tutor-page">
        <div className="card">
          <EmptyState
            title="튜터 세션을 열지 못했어요"
            description={error ?? '오답 노트에서 다시 시작해 볼까요?'}
            action={
              <div className="row gap">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => navigate('/drill')}
                >
                  드릴로 이동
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

  const detail = session.atomDetail;

  return (
    <div className="page tutor-page">
      <div className="tutor-topbar">
        <button
          type="button"
          className="icon-btn"
          onClick={() => navigate('/drill')}
          aria-label="드릴로 돌아가기"
        >
          <ArrowLeftIcon />
        </button>
        <div className="tutor-title">
          <span className="eyebrow">AI 튜터 · 이해할 때까지 짚어보기</span>
          <h1>{session.atomTitle}</h1>
        </div>
        <div className="fsm-steps" aria-label="교정 진행 단계">
          {FSM_STEPS.map((step, index) => (
            <span
              key={step.id}
              className={`fsm-step ${index < activeStep ? 'is-done' : ''} ${
                index === activeStep ? 'is-active' : ''
              }`}
            >
              {index < activeStep ? <CheckIcon width={13} height={13} /> : index + 1} {step.label}
            </span>
          ))}
        </div>
      </div>

      <div className="tutor-layout">
        <aside className="card diagnosis-card">
          <h2>내가 푼 문제 & 진단</h2>
          <div className="diagnosis-block">
            <span className="label">내 답안</span>
            <p>{session.originalAnswer || '(모르겠어요)'}</p>
          </div>
          {detail && (
            <>
              <div className="diagnosis-block">
                <span className="label">한 줄 핵심</span>
                <p>{detail.elevatorPitch}</p>
              </div>
              <div className="diagnosis-block">
                <span className="label">체크포인트</span>
                <ul className="rubric-list">
                  {detail.rubric.slice(0, 5).map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
              {detail.misconceptions.length > 0 && (
                <div className="diagnosis-block">
                  <span className="label">흔한 오개념</span>
                  <ul className="misconception-mini">
                    {detail.misconceptions.slice(0, 3).map((item) => (
                      <li key={item.wrong}>
                        <strong>{item.wrong}</strong>
                        <span>{item.actual}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="source-links">
                {detail.sources.slice(0, 3).map((source) => (
                  <a
                    key={`${source.repo}-${source.path}`}
                    href={`https://github.com/${source.repo}/blob/${source.commit ?? 'HEAD'}/${source.path}`}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    {source.repo} 원문 보기 ↗
                  </a>
                ))}
              </div>
            </>
          )}
          <p className="diagnosis-foot">
            통과하면 <strong>10분 뒤</strong> 한 번 더, 내일 다시 복습해 기억을 굳혀요.
          </p>
        </aside>

        <section className="card tutor-chat">
          <div className="chat-scroll" ref={scrollRef}>
            {session.messages.map((item, index) => (
              <div
                key={`${item.createdAt}-${index}`}
                className={`chat-bubble ${item.role === 'user' ? 'is-user' : 'is-assistant'}`}
              >
                {item.role === 'assistant' && (
                  <div className="chat-avatar">
                    <SparkIcon width={16} height={16} />
                  </div>
                )}
                <div className="chat-content">
                  {item.gear && <span className="chat-gear">{item.gear}</span>}
                  <Markdown>{item.content}</Markdown>
                </div>
              </div>
            ))}
            {sending && (
              <div className="chat-bubble is-assistant">
                <div className="chat-avatar">
                  <SparkIcon width={16} height={16} />
                </div>
                <div className="typing">
                  <span />
                  <span />
                  <span />
                </div>
              </div>
            )}
          </div>

          {session.resolved && (
            <div className="resolved-banner">
              <CheckIcon width={18} height={18} />
              <span>이 개념을 이해하고 확인 문제까지 통과했어요.</span>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => navigate('/drill')}
              >
                다음 드릴 <ArrowRightIcon width={16} height={16} />
              </button>
            </div>
          )}

          <div className="gear-row">
            {GEARS.map((gear, index) => (
              <button
                key={gear.id}
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={sending}
                onClick={() => void send(gear.id)}
              >
                {gear.label} <kbd>Alt+{index + 1}</kbd>
              </button>
            ))}
          </div>

          <form
            className="chat-input"
            onSubmit={(event) => {
              event.preventDefault();
              void send(undefined, message);
            }}
          >
            <input
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              placeholder="궁금한 점을 자유롭게 물어보세요. 예: 왜 microtask가 먼저 실행되나요?"
              disabled={sending}
            />
            <button type="submit" className="btn btn-primary" disabled={sending || !message.trim()}>
              보내기
            </button>
          </form>

          <div className="micro-check-zone">
            {!microCheck && !session.microCheck && (
              <button
                type="button"
                className="btn btn-primary btn-lg btn-block"
                disabled={microLoading}
                onClick={() => void openMicroCheck()}
              >
                {microLoading ? '확인 문제를 준비하고 있어요…' : '이해했어요! 확인 문제 풀기'}
              </button>
            )}

            {(microCheck ?? session.microCheck) && (
              <div className="micro-card">
                <div className="micro-head">
                  <strong>이해 확인 문제</strong>
                  {(microResult?.passed ?? session.microCheck?.passed) && (
                    <span className="pill pill-success">통과</span>
                  )}
                </div>
                {(() => {
                  const check = microCheck ?? session.microCheck;
                  if (!check) return null;
                  const question = check.question;
                  const choices = (question.choices ?? []) as QuestionChoice[];
                  const passed = microResult?.passed ?? check.passed;
                  return (
                    <>
                      <div className="micro-stem">
                        <Markdown>{question.stem}</Markdown>
                        {question.codeSnippet && (
                          <pre className="code-block">
                            <code>{question.codeSnippet}</code>
                          </pre>
                        )}
                      </div>

                      {!passed &&
                        (choices.length > 0 ? (
                          <div className="choice-list compact">
                            {choices.map((choice) => (
                              <button
                                key={choice.key}
                                type="button"
                                className="choice"
                                disabled={microLoading}
                                onClick={() => void submitMicro(choice.key)}
                              >
                                <span className="choice-key">{choice.key}</span>
                                <span className="choice-text">{choice.text}</span>
                              </button>
                            ))}
                          </div>
                        ) : (
                          <form
                            className="micro-answer"
                            onSubmit={(event) => {
                              event.preventDefault();
                              void submitMicro(microAnswer);
                            }}
                          >
                            <textarea
                              rows={3}
                              value={microAnswer}
                              onChange={(event) => setMicroAnswer(event.target.value)}
                              placeholder="방금 배운 내용을 한두 문장으로 요약해 보세요."
                              disabled={microLoading}
                            />
                            <button
                              type="submit"
                              className="btn btn-primary"
                              disabled={microLoading || !microAnswer.trim()}
                            >
                              확인하기
                            </button>
                          </form>
                        ))}

                      {microResult && (
                        <div
                          className={`micro-feedback ${microResult.passed ? 'success' : 'danger'}`}
                        >
                          <Markdown>{microResult.feedbackMd}</Markdown>
                          {microResult.passed ? (
                            <p>
                              {microResult.nextDueAt
                                ? '10분 뒤 세션 재검증이 예약됐어요. 다음 문제로 넘어가도 좋아요.'
                                : '다음 복습 주기에 다시 확인할게요.'}
                            </p>
                          ) : (
                            <p>같은 문제를 한 번 더 풀거나, 위 기어로 설명을 다시 요청해 보세요.</p>
                          )}
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
