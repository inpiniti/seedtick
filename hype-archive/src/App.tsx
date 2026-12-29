import {
  ArrowLeft,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Eye,
  FileText,
  Flame,
  Hash,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Timer,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  boardKey,
  fetchSnapshotBundle,
  fetchSnapshotDates,
  type GatewayErrorInfo,
  rankKey,
} from './api';
import type { HypeBoardView, HypeEntryView, SnapshotView } from './types';
import { thumbnailUrl, watchUrl } from './types';

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function toDateString(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function todayString(): string {
  return toDateString(new Date());
}

function formatCapturedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

function formatDateTitle(date: string): string {
  const [y = '', m = '', d = ''] = date.split('-');
  return `${y}년 ${Number(m)}월 ${Number(d)}일`;
}

function deltaOf(
  previousRanks: Map<string, number>,
  board: HypeBoardView,
  entry: HypeEntryView
): number | 'new' | null {
  const previous = previousRanks.get(rankKey(board, entry.videoId));
  if (previous === undefined) {
    return previousRanks.size === 0 ? null : 'new';
  }
  return previous - entry.rank;
}

function DeltaBadge({ delta }: { delta: number | 'new' | null }) {
  if (delta === 'new') return <span className="delta delta--new">NEW</span>;
  if (delta === null) return <span className="delta delta--none">-</span>;
  if (delta > 0) return <span className="delta delta--up">▲ {delta}</span>;
  if (delta < 0) return <span className="delta delta--down">▼ {Math.abs(delta)}</span>;
  return <span className="delta delta--none">-</span>;
}

interface CalendarProps {
  month: Date;
  availableDates: Set<string>;
  selectedDate: string;
  onMonthChange: (date: Date) => void;
  onSelect: (date: string) => void;
}

function Calendar({ month, availableDates, selectedDate, onMonthChange, onSelect }: CalendarProps) {
  const year = month.getFullYear();
  const monthIndex = month.getMonth();
  const firstWeekday = new Date(year, monthIndex, 1).getDay();
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const cells: Array<string | null> = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => toDateString(new Date(year, monthIndex, i + 1))),
  ];
  while (cells.length % 7 !== 0) cells.push(null);

  return (
    <div className="calendar" aria-label="날짜 선택">
      <div className="calendar__header">
        <button
          type="button"
          className="icon-button"
          aria-label="이전 달"
          onClick={() => onMonthChange(new Date(year, monthIndex - 1, 1))}
        >
          <ChevronLeft size={18} />
        </button>
        <strong>
          {year}년 {monthIndex + 1}월
        </strong>
        <button
          type="button"
          className="icon-button"
          aria-label="다음 달"
          onClick={() => onMonthChange(new Date(year, monthIndex + 1, 1))}
        >
          <ChevronRight size={18} />
        </button>
      </div>
      <div className="calendar__grid calendar__grid--weekdays" aria-hidden="true">
        {WEEKDAYS.map((day) => (
          <span key={day}>{day}</span>
        ))}
      </div>
      <div className="calendar__grid">
        {cells.map((date, index) =>
          date === null ? (
            <span key={`empty-${index}`} className="calendar__cell calendar__cell--empty" />
          ) : (
            <button
              key={date}
              type="button"
              className={[
                'calendar__cell',
                date === selectedDate ? 'calendar__cell--selected' : '',
                availableDates.has(date) ? 'calendar__cell--available' : '',
                date === todayString() ? 'calendar__cell--today' : '',
              ].join(' ')}
              disabled={!availableDates.has(date)}
              aria-pressed={date === selectedDate}
              aria-label={formatDateTitle(date)}
              onClick={() => onSelect(date)}
            >
              {Number(date.slice(-2))}
              {availableDates.has(date) && <span className="calendar__dot" aria-hidden="true" />}
            </button>
          )
        )}
      </div>
      <p className="calendar__hint">
        <CalendarDays size={12} /> 점이 있는 날짜에 스냅샷이 있어요
      </p>
    </div>
  );
}

interface EntryListProps {
  board: HypeBoardView;
  query: string;
  selectedVideoId: string | null;
  previousRanks: Map<string, number>;
  onSelect: (entry: HypeEntryView) => void;
}

function EntryList({ board, query, selectedVideoId, previousRanks, onSelect }: EntryListProps) {
  const keyword = query.trim().toLowerCase();
  const entries = keyword
    ? board.entries.filter(
        (entry) =>
          entry.title.toLowerCase().includes(keyword) ||
          (entry.channelName ?? '').toLowerCase().includes(keyword)
      )
    : board.entries;

  if (entries.length === 0) {
    return (
      <div className="empty empty--compact">
        <Search size={24} />
        <p className="empty__title">찾는 영상이 없어요</p>
        <p className="empty__description">다른 검색어로 다시 찾아봐요</p>
      </div>
    );
  }

  return (
    <ul className="entry-list">
      {entries.map((entry) => {
        const selected = entry.videoId === selectedVideoId;
        return (
          <li key={`${boardKey(board)}-${entry.videoId}`}>
            <button
              type="button"
              className={`entry-item${selected ? ' entry-item--selected' : ''}`}
              aria-pressed={selected}
              onClick={() => onSelect(entry)}
            >
              <span className={`entry-item__rank${entry.rank <= 3 ? ' entry-item__rank--top' : ''}`}>
                {entry.rank}
              </span>
              <span className="entry-item__thumb">
                <img
                  src={thumbnailUrl(entry.videoId)}
                  alt=""
                  loading="lazy"
                  onError={(event) => {
                    event.currentTarget.style.visibility = 'hidden';
                  }}
                />
                {entry.durationText && (
                  <span className="entry-item__duration">{entry.durationText}</span>
                )}
              </span>
              <span className="entry-item__body">
                <span className="entry-item__title">{entry.title}</span>
                <span className="entry-item__channel">{entry.channelName ?? '알 수 없는 채널'}</span>
                <span className="entry-item__meta">
                  {[entry.viewCountText, entry.publishedTimeText, entry.badgeLabel]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>
              <DeltaBadge delta={deltaOf(previousRanks, board, entry)} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function EntryDetail({
  entry,
  boardTitle,
  onBack,
}: {
  entry: HypeEntryView;
  boardTitle: string;
  onBack: () => void;
}) {
  const [descriptionOpen, setDescriptionOpen] = useState(false);
  const summary = entry.summary;
  const channelUrl = entry.channelId
    ? `https://www.youtube.com/channel/${entry.channelId}`
    : null;
  const videoUrl = watchUrl(entry.videoId);

  return (
    <article className="detail">
      <button type="button" className="detail-back" onClick={onBack}>
        <ArrowLeft size={16} aria-hidden="true" />
        목록으로
      </button>

      <header className="detail__head">
        <a
          className="detail__thumb"
          href={videoUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`${entry.title} 유튜브에서 보기`}
        >
          <img
            src={thumbnailUrl(entry.videoId)}
            alt={entry.title}
            onError={(event) => {
              event.currentTarget.style.visibility = 'hidden';
            }}
          />
          <span className="detail__play">
            <Play size={34} fill="currentColor" />
          </span>
          {entry.durationText && <span className="detail__duration">{entry.durationText}</span>}
        </a>

        <div className="detail__info">
          <div className="detail__chips">
            <span className="rank-chip">{entry.badgeLabel ?? `${boardTitle} ${entry.rank}위`}</span>
            {entry.publishedTimeText && (
              <span className="meta-chip">
                <Clock size={13} /> {entry.publishedTimeText}
              </span>
            )}
            {entry.viewCountText && (
              <span className="meta-chip">
                <Eye size={13} /> {entry.viewCountText}
              </span>
            )}
            {entry.durationText && (
              <span className="meta-chip">
                <Timer size={13} /> {entry.durationText}
              </span>
            )}
          </div>
          <h2 className="detail__title">{entry.title}</h2>
          {channelUrl ? (
            <a
              className="detail__channel"
              href={channelUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              {entry.channelName ?? '채널 보기'}
            </a>
          ) : (
            <p className="detail__channel">{entry.channelName ?? '알 수 없는 채널'}</p>
          )}
          <a
            className="primary-button"
            href={videoUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            원본 영상 보기 <ExternalLink size={16} />
          </a>
        </div>
      </header>

      <section className="detail-section" aria-label="AI 분석 요약">
        <div className="section-head">
          <h3 className="section-title">
            <Sparkles size={15} /> AI 분석 요약
          </h3>
          {summary && (
            <span className="source-chip">
              {summary.source === 'captions' ? '자막 기반' : '설명란 기반'}
            </span>
          )}
        </div>
        {summary ? (
          <>
            <p className="summary-core">{summary.core}</p>
            {summary.timeline.length > 0 && (
              <div className="summary-block">
                <h4>타임라인별 전개</h4>
                <ol className="summary-list">
                  {summary.timeline.map((line, index) => (
                    <li key={index}>{line}</li>
                  ))}
                </ol>
              </div>
            )}
            {summary.hypeFactors.length > 0 && (
              <div className="summary-block">
                <h4>
                  <Flame size={14} /> 하이프 인기 요인
                </h4>
                <ul className="summary-list summary-list--icon">
                  {summary.hypeFactors.map((line, index) => (
                    <li key={index}>
                      <Flame size={14} aria-hidden="true" />
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        ) : (
          <div className="empty empty--inline">
            <FileText size={24} />
            <p className="empty__title">아직 요약이 없어요</p>
            <p className="empty__description">
              수집 파이프라인이 자막이나 설명란으로 요약을 만들면 여기에 보여요
            </p>
          </div>
        )}
      </section>

      {entry.description && (
        <section className="detail-section" aria-label="영상 설명란">
          <h3 className="section-title">영상 설명란</h3>
          <div className="description-box">
            <p className={descriptionOpen ? '' : 'description-box__clamped'}>{entry.description}</p>
            <button
              type="button"
              className="text-button"
              onClick={() => setDescriptionOpen((open) => !open)}
            >
              {descriptionOpen ? '접기' : '더보기'}
            </button>
          </div>
        </section>
      )}

      {summary && summary.keywords.length > 0 && (
        <section className="detail-section" aria-label="키워드">
          <h3 className="section-title">
            <Hash size={15} /> 키워드
          </h3>
          <div className="keyword-row">
            {summary.keywords.map((keyword) => (
              <span key={keyword} className="keyword-chip">
                <Hash size={12} />
                {keyword}
              </span>
            ))}
          </div>
        </section>
      )}

      <section className="detail-section" aria-label="원문 링크">
        <h3 className="section-title">
          <ExternalLink size={15} /> 원문 링크
        </h3>
        <div className="link-list">
          <a className="link-row" href={videoUrl} target="_blank" rel="noopener noreferrer">
            <span className="link-row__label">유튜브 영상</span>
            <span className="link-row__url">{videoUrl}</span>
            <ExternalLink size={14} aria-hidden="true" />
          </a>
          {channelUrl && (
            <a className="link-row" href={channelUrl} target="_blank" rel="noopener noreferrer">
              <span className="link-row__label">채널</span>
              <span className="link-row__url">{channelUrl}</span>
              <ExternalLink size={14} aria-hidden="true" />
            </a>
          )}
        </div>
      </section>
    </article>
  );
}

function SkeletonList() {
  return (
    <div className="entry-list" aria-label="불러오는 중" aria-busy="true">
      {[0, 1, 2, 3, 4, 5, 6].map((index) => (
        <div key={index} className="skeleton-row">
          <span className="skeleton skeleton--rank" />
          <span className="skeleton skeleton--thumb" />
          <span className="skeleton-lines">
            <span className="skeleton skeleton--line" />
            <span className="skeleton skeleton--lineShort" />
          </span>
        </div>
      ))}
    </div>
  );
}

function DetailSkeleton() {
  return (
    <div className="detail-skeleton" aria-hidden="true">
      <div className="detail-skeleton__head">
        <span className="skeleton detail-skeleton__thumb" />
        <div className="detail-skeleton__lines">
          <span className="skeleton skeleton--meta" />
          <span className="skeleton skeleton--title" />
          <span className="skeleton skeleton--titleShort" />
          <span className="skeleton skeleton--meta" />
        </div>
      </div>
      <div className="detail-skeleton__section">
        <span className="skeleton skeleton--heading" />
        <span className="skeleton skeleton--text" />
        <span className="skeleton skeleton--textShort" />
        <span className="skeleton skeleton--text" />
      </div>
      <div className="detail-skeleton__section">
        <span className="skeleton skeleton--heading" />
        <span className="skeleton skeleton--text" />
        <span className="skeleton skeleton--textShort" />
      </div>
    </div>
  );
}

export default function App() {
  const initialParams = useMemo(() => new URLSearchParams(window.location.search), []);
  const [availableDates, setAvailableDates] = useState<Set<string>>(new Set());
  const [selectedDate, setSelectedDate] = useState<string>(
    initialParams.get('date') ?? todayString()
  );
  const [month, setMonth] = useState<Date>(() => {
    const base = initialParams.get('date') ?? todayString();
    const [y = 0, m = 1] = base.split('-').map(Number);
    return new Date(y, m - 1, 1);
  });
  const [snapshot, setSnapshot] = useState<SnapshotView | null>(null);
  const [previousRanks, setPreviousRanks] = useState<Map<string, number>>(new Map());
  const [boardKeyState, setBoardKeyState] = useState<string>(initialParams.get('board') ?? 'overall|');
  const [selectedVideoId, setSelectedVideoId] = useState<string | null>(initialParams.get('video'));
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [demoMode, setDemoMode] = useState(false);
  const [datesError, setDatesError] = useState<GatewayErrorInfo | null>(null);
  const [snapshotError, setSnapshotError] = useState<GatewayErrorInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [datesTick, setDatesTick] = useState(0);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setDatesError(null);
    (async () => {
      try {
        const { dates, demo, error: gatewayError } = await fetchSnapshotDates();
        if (cancelled) return;
        setDemoMode(demo);
        setDatesError(gatewayError ?? null);
        setAvailableDates(new Set(dates));
        if (dates.length > 0 && !dates.includes(selectedDate)) {
          setSelectedDate(dates[0] as string);
        }
      } catch {
        if (!cancelled) setError('날짜를 불러오지 못했어요. 잠시 뒤에 다시 시도해 주세요.');
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datesTick]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSnapshotError(null);
    (async () => {
      try {
        const bundle = await fetchSnapshotBundle(selectedDate);
        if (cancelled) return;
        const data = bundle.snapshot;
        setSnapshot(data);
        setPreviousRanks(bundle.previousRanks);
        setDemoMode(bundle.demo);
        setSnapshotError(bundle.error ?? null);
        const boards = data?.boards ?? [];
        const exists = boards.some((board) => boardKey(board) === boardKeyState);
        if (!exists && boards[0]) setBoardKeyState(boardKey(boards[0]));
        const currentBoard = boards.find((board) => boardKey(board) === boardKeyState) ?? boards[0];
        const videoExists =
          currentBoard?.entries.some((entry) => entry.videoId === selectedVideoId) ?? false;
        if (!videoExists) setSelectedVideoId(currentBoard?.entries[0]?.videoId ?? null);
      } catch {
        if (!cancelled) setError('스냅샷을 불러오지 못했어요. 잠시 뒤에 다시 시도해 주세요.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // 날짜가 바뀔 때만 다시 불러와요. 보드/영상 선택은 아래에서 보정해요.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDate, reloadTick]);

  const board = useMemo(
    () =>
      snapshot?.boards.find((candidate) => boardKey(candidate) === boardKeyState) ??
      snapshot?.boards[0],
    [snapshot, boardKeyState]
  );
  const selectedEntry = useMemo(
    () =>
      board?.entries.find((entry) => entry.videoId === selectedVideoId) ?? board?.entries[0],
    [board, selectedVideoId]
  );

  useEffect(() => {
    const params = new URLSearchParams();
    params.set('date', selectedDate);
    if (board) params.set('board', boardKey(board));
    if (selectedVideoId) params.set('video', selectedVideoId);
    window.history.replaceState(null, '', `${window.location.pathname}?${params.toString()}`);
  }, [selectedDate, board, selectedVideoId]);

  const sortedDates = useMemo(() => Array.from(availableDates).sort(), [availableDates]);
  const selectedDateIndex = sortedDates.indexOf(selectedDate);
  const prevDate = selectedDateIndex > 0 ? sortedDates[selectedDateIndex - 1] : null;
  const nextDate =
    selectedDateIndex >= 0 && selectedDateIndex < sortedDates.length - 1
      ? sortedDates[selectedDateIndex + 1]
      : null;

  const handleSelectDate = (date: string) => {
    setSelectedDate(date);
    setSelectedVideoId(null);
    setQuery('');
    setCalendarOpen(false);
    setMobileDetailOpen(false);
    const [y = 0, m = 1] = date.split('-').map(Number);
    if (y && m) setMonth(new Date(y, m - 1, 1));
  };

  const handleSelectEntry = (entry: HypeEntryView) => {
    setSelectedVideoId(entry.videoId);
    setMobileDetailOpen(true);
  };

  const noticeError = snapshotError ?? datesError;
  const handleRetry = () => {
    setDatesTick((tick) => tick + 1);
    setReloadTick((tick) => tick + 1);
  };

  const showMobileDetail = Boolean(mobileDetailOpen && selectedEntry && board && !error);

  return (
    <div className="app">
      <header className="top">
        <h1 className="top-title">
          <Flame size={18} className="top-title-icon" aria-hidden="true" />
          하이프 아카이브
        </h1>
        <span className="top-subtitle">유튜브 하이프 리더보드 일별 스냅샷</span>
        <div className="top-spacer" />
        {demoMode && <span className="badge badge-amber">데모 데이터</span>}
        {snapshot && (
          <span className="top-meta">수집 시각 {formatCapturedAt(snapshot.capturedAt)}</span>
        )}
        <button type="button" className="btn" onClick={handleRetry}>
          <RefreshCw size={14} aria-hidden="true" />
          다시 시도
        </button>
      </header>

      {demoMode && !loading && (
        <div className="demo-banner" role="status" aria-live="polite">
          <div className="demo-banner__body">
            <p className="demo-banner__title">
              지금 보고 있는 {snapshot?.date ?? selectedDate} 스냅샷은 데모 데이터예요.
            </p>
            <p className="demo-banner__description">
              운영 DB에서 실제 수집 스냅샷을 불러오지 못했어요.
              {noticeError ? ` 게이트웨이 오류: ${noticeError.message}` : ''}
            </p>
          </div>
          <button type="button" className="demo-banner__retry" onClick={handleRetry}>
            <RefreshCw size={14} aria-hidden="true" />
            다시 시도
          </button>
        </div>
      )}

      <div className={`layout${showMobileDetail ? ' layout--detail' : ''}`}>
        <aside className="side" aria-label="스냅샷 목록">
          <div className="side-controls">
            <div className="date-row">
              <button
                type="button"
                className="icon-button"
                aria-label="이전 날짜"
                disabled={!prevDate}
                onClick={() => prevDate && handleSelectDate(prevDate)}
              >
                <ChevronLeft size={18} />
              </button>
              <button
                type="button"
                className="date-picker"
                aria-expanded={calendarOpen}
                aria-label={`날짜 선택: ${formatDateTitle(selectedDate)}`}
                onClick={() => {
                  setCalendarOpen((open) => !open);
                  const [y = 0, m = 1] = selectedDate.split('-').map(Number);
                  if (y && m) setMonth(new Date(y, m - 1, 1));
                }}
              >
                <CalendarDays size={15} aria-hidden="true" />
                <span className="date-picker__label">{formatDateTitle(selectedDate)}</span>
                <ChevronDown
                  size={15}
                  className={`date-picker__chev${calendarOpen ? ' date-picker__chev--open' : ''}`}
                  aria-hidden="true"
                />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label="다음 날짜"
                disabled={!nextDate}
                onClick={() => nextDate && handleSelectDate(nextDate)}
              >
                <ChevronRight size={18} />
              </button>
            </div>

            {calendarOpen && (
              <Calendar
                month={month}
                availableDates={availableDates}
                selectedDate={selectedDate}
                onMonthChange={setMonth}
                onSelect={handleSelectDate}
              />
            )}

            <select
              className="select-input"
              aria-label="보드 선택"
              value={board ? boardKey(board) : boardKeyState}
              disabled={!snapshot || snapshot.boards.length === 0}
              onChange={(event) => {
                const nextKey = event.target.value;
                setBoardKeyState(nextKey);
                const nextBoard = snapshot?.boards.find(
                  (candidate) => boardKey(candidate) === nextKey
                );
                setSelectedVideoId(nextBoard?.entries[0]?.videoId ?? null);
                setMobileDetailOpen(false);
              }}
            >
              {snapshot && snapshot.boards.length > 0 ? (
                snapshot.boards.map((candidate) => (
                  <option key={boardKey(candidate)} value={boardKey(candidate)}>
                    {candidate.board === 'overall' ? '전체 Top 100' : candidate.title} (
                    {candidate.entries.length})
                  </option>
                ))
              ) : (
                <option value={boardKeyState}>보드를 불러오는 중</option>
              )}
            </select>

            <label className="search-field">
              <Search size={16} aria-hidden="true" />
              <input
                type="search"
                value={query}
                placeholder="제목이나 채널명으로 찾아보기"
                aria-label="영상 검색"
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
          </div>

          <div className="side-list">
            {error ? (
              <div className="empty empty--compact">
                <p className="empty__title">목록을 불러오지 못했어요</p>
                <p className="empty__description">잠시 뒤에 다시 시도해 주세요</p>
                <button type="button" className="btn small" onClick={handleRetry}>
                  <RefreshCw size={14} aria-hidden="true" />
                  다시 시도
                </button>
              </div>
            ) : loading ? (
              <SkeletonList />
            ) : availableDates.size === 0 ? (
              <div className="empty empty--compact">
                <CalendarDays size={24} />
                <p className="empty__title">아직 수집된 스냅샷이 없어요</p>
                <p className="empty__description">
                  운영 DB에 저장된 스냅샷이 생기면 날짜별로 여기에 보여요
                </p>
              </div>
            ) : !board ? (
              <div className="empty empty--compact">
                <CalendarDays size={24} />
                <p className="empty__title">이 날짜에는 아직 스냅샷이 없어요</p>
                <p className="empty__description">매일 밤 11시 50분에 자동으로 수집해요</p>
              </div>
            ) : (
              <EntryList
                board={board}
                query={query}
                selectedVideoId={selectedEntry?.videoId ?? null}
                previousRanks={previousRanks}
                onSelect={handleSelectEntry}
              />
            )}
          </div>

          <div
            className="side-foot"
            title="순위는 매일 밤 11시 50분(KST) 수집 기준이에요. 그날 잠깐 진입했다 빠진 영상은 남지 않을 수 있어요. 영상과 썸네일은 유튜브 원본에서 불러오고, 요약은 자막이나 설명란으로 만들어요."
          >
            매일 밤 11시 50분(KST) 수집 · 요약은 자막/설명란 기반
          </div>
        </aside>

        <main className="main">
          {error ? (
            <div className="state-panel">
              <p className="state-panel__title">잠시 연결이 어려워요</p>
              <p className="state-panel__description">{error}</p>
              <button type="button" className="primary-button" onClick={handleRetry}>
                다시 시도하기
              </button>
            </div>
          ) : loading ? (
            <DetailSkeleton />
          ) : availableDates.size === 0 ? (
            <div className="state-panel">
              <CalendarDays size={28} />
              <p className="state-panel__title">아직 수집된 스냅샷이 없어요</p>
              <p className="state-panel__description">
                운영 DB에 저장된 스냅샷이 생기면 날짜별로 여기에 보여요. 매일 밤 11시 50분에
                자동으로 수집해요.
              </p>
            </div>
          ) : !board ? (
            <div className="state-panel">
              <CalendarDays size={28} />
              <p className="state-panel__title">이 날짜에는 아직 스냅샷이 없어요</p>
              <p className="state-panel__description">매일 밤 11시 50분에 자동으로 수집해요</p>
            </div>
          ) : selectedEntry ? (
            <EntryDetail
              key={selectedEntry.videoId}
              entry={selectedEntry}
              boardTitle={board.title}
              onBack={() => setMobileDetailOpen(false)}
            />
          ) : (
            <div className="state-panel">
              <FileText size={28} />
              <p className="state-panel__title">볼 영상이 없어요</p>
              <p className="state-panel__description">다른 날짜나 보드를 선택해 봐요</p>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
