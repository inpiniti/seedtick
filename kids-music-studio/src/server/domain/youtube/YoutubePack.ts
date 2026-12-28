// 유튜브 업로드 패키지 생성 — 제목 후보, 챕터 타임스탬프가 포함된 설명란, 태그, 고정 댓글.

import { formatClock, formatDurationKo } from '../../../shared/format.ts';
import { buildTimeline } from '../../../shared/timeline.ts';
import type { Project } from '../../../shared/types.ts';

export interface YoutubePack {
  overlayTitle: string;
  titles: string[];
  description: string;
  tags: string[];
  tagsLine: string;
  hashtagsLine: string;
  pinnedComment: string;
  chapters: Array<{ timeSec: number; label: string }>;
  durationSec: number;
  durationLabel: string;
  durationTextKo: string;
}

export function buildYoutubePack(project: Project): YoutubePack {
  const timeline = buildTimeline({
    tracks: project.tracks,
    images: project.images,
    timeline: project.timeline,
  });
  const plan = project.plan;
  const youtube = plan?.youtube;
  const overlayTitle = project.timeline.overlayTitle?.trim() || youtube?.overlayTitle || 'cute happy music';
  const titles = youtube?.titleCandidates?.length
    ? youtube.titleCandidates
    : [`${project.themeKo || '키즈 음악'} | 만 2세 키즈 음악`];
  const intro =
    youtube?.descriptionIntroKo ||
    '만 2세 아기와 함께 듣기 좋은 신나고 경쾌한 키즈 음악이에요.';
  const tags = youtube?.tags ?? [];
  const pinnedComment = youtube?.pinnedCommentKo ?? '';

  const chapters = timeline.chapters.map((chapter) => ({
    timeSec: chapter.timeSec,
    label: chapter.titleKo,
  }));
  const chapterLines = chapters.map((chapter) => `${formatClock(chapter.timeSec)} ${chapter.label}`);
  const durationTextKo = formatDurationKo(timeline.totalDurationSec);

  const descriptionParts: string[] = [intro.trim()];
  descriptionParts.push(`⏱ 총 재생 시간: ${formatClock(timeline.totalDurationSec)} (${durationTextKo})`);
  if (chapterLines.length > 0) {
    descriptionParts.push(['', '🎵 타임스탬프', ...chapterLines].join('\n'));
  }
  descriptionParts.push('', '💙 구독과 좋아요는 큰 힘이 돼요!');
  if (tags.length > 0) {
    descriptionParts.push('', tags.map((tag) => `#${tag.replace(/^#/, '').replace(/\s+/g, '')}`).join(' '));
  }

  return {
    overlayTitle,
    titles,
    description: descriptionParts.join('\n'),
    tags,
    tagsLine: tags.join(', '),
    hashtagsLine: tags.map((tag) => `#${tag.replace(/^#/, '').replace(/\s+/g, '')}`).join(' '),
    pinnedComment,
    chapters,
    durationSec: timeline.totalDurationSec,
    durationLabel: formatClock(timeline.totalDurationSec),
    durationTextKo,
  };
}

export function buildUploadPackText(project: Project, pack: YoutubePack): string {
  const lines: string[] = [];
  lines.push(`# 유튜브 업로드 패키지 — ${project.name}`);
  lines.push(`테마: ${project.themeKo || '(없음)'}`);
  lines.push(`영상 길이: ${pack.durationLabel} (${pack.durationTextKo})`);
  lines.push('');
  lines.push('## 제목 후보');
  pack.titles.forEach((title, index) => lines.push(`${index + 1}. ${title}`));
  lines.push('');
  lines.push('## 영상 상단 타이틀 (썸네일 공용)');
  lines.push(pack.overlayTitle);
  lines.push('');
  lines.push('## 설명란');
  lines.push(pack.description);
  lines.push('');
  lines.push('## 태그 (쉼표 구분)');
  lines.push(pack.tagsLine);
  lines.push('');
  lines.push('## 해시태그');
  lines.push(pack.hashtagsLine);
  if (pack.pinnedComment) {
    lines.push('');
    lines.push('## 고정 댓글');
    lines.push(pack.pinnedComment);
  }
  lines.push('');
  return lines.join('\n');
}
