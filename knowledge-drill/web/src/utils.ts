import type { DrillMode, QuestionType } from '@shared/types';
import { useEffect, useState } from 'react';

export const DOMAIN_LABELS: Record<string, string> = {
  '01-cs-os-architecture': 'OS & 컴퓨터 구조',
  '02-network-protocols': '네트워크 & 프로토콜',
  '03-database-storage': '데이터베이스 & 스토리지',
  '04-data-structures-algorithms': '자료구조 & 알고리즘',
  '05-javascript-typescript': 'JavaScript & TypeScript',
  '06-frontend-browser-web': '브라우저 & 프론트엔드',
  '07-backend-distributed-systems': '백엔드 & 분산 시스템',
  '08-security-cryptography': '보안 & 암호학',
  '09-software-design-patterns': '소프트웨어 공학 & 패턴',
  '10-linux-shell-devops': '리눅스·셸·컨테이너',
  '11-classic-cs-papers': '고전 CS 논문',
};

export function domainLabel(domain: string | null | undefined): string {
  if (!domain) return '기타';
  return DOMAIN_LABELS[domain] ?? domain;
}

export interface Route {
  path: string;
  parts: string[];
  query: URLSearchParams;
}

export function parseHash(hash = window.location.hash): Route {
  const raw = hash.replace(/^#/, '') || '/';
  const [pathname, search = ''] = raw.split('?');
  const path = pathname.startsWith('/') ? pathname : `/${pathname}`;
  return {
    path,
    parts: path.split('/').filter(Boolean),
    query: new URLSearchParams(search),
  };
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseHash());
  useEffect(() => {
    const onChange = () => setRoute(parseHash());
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}

export function navigate(path: string): void {
  window.location.hash = path;
}

export function formatDate(iso: string | null | undefined, withTime = false): string {
  if (!iso) return '아직 없어요';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '알 수 없음';
  return date.toLocaleDateString('ko-KR', {
    month: 'short',
    day: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
  });
}

export function relativeTime(iso: string | null | undefined): string {
  if (!iso) return '기록 없음';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '알 수 없음';
  const diff = Date.now() - then;
  const minutes = Math.round(diff / 60_000);
  if (minutes < 1) return '방금 전';
  if (minutes < 60) return `${minutes}분 전`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}시간 전`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}일 전`;
  return formatDate(iso);
}

export function nextDueLabel(iso: string | null | undefined): string {
  if (!iso) return '예정 없음';
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return '알 수 없음';
  const diff = time - Date.now();
  if (diff <= 0) return '지금 복습할 때예요';
  const minutes = Math.round(diff / 60_000);
  if (minutes < 60) return `${minutes}분 뒤`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}시간 뒤`;
  return `${Math.round(hours / 24)}일 뒤`;
}

export function percent(value: number | null | undefined, digits = 0): string {
  if (value == null || Number.isNaN(value)) return '—';
  return `${(value * 100).toFixed(digits)}%`;
}

export function modeLabel(mode: DrillMode): string {
  if (mode === 'mcq-first') return '5지선다 중심';
  if (mode === 'interview') return '서술·시나리오 중심';
  return '자동 숙달 사다리';
}

export function stageLabel(stage: number): string {
  if (stage <= 1) return 'Stage 1 · 5지선다';
  if (stage === 2) return 'Stage 2 · 단답·코드 예측';
  if (stage === 3) return 'Stage 3 · 주관식 설명';
  return 'Stage 4 · 설계 시나리오';
}

export function typeLabel(type: QuestionType): string {
  const labels: Record<QuestionType, string> = {
    mcq5: '5지선다',
    short: '단답형',
    cloze: '빈칸 채우기',
    code_trace: '코드 실행 추적',
    open_ended: '주관식 서술',
    scenario: '설계 시나리오',
  };
  return labels[type] ?? type;
}

export function difficultyLabel(difficulty: number): string {
  return (
    '★'.repeat(Math.max(1, Math.min(5, difficulty))) +
    '☆'.repeat(5 - Math.max(1, Math.min(5, difficulty)))
  );
}

export function initials(title: string): string {
  return title.slice(0, 1).toUpperCase();
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
