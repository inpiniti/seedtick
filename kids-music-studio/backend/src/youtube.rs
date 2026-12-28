// 유튜브 업로드 패키지 생성 — 제목 후보, 챕터 타임스탬프가 포함된 설명란, 태그, 고정 댓글.
// src/server/domain/youtube/YoutubePack.ts 이식.

use crate::format::{format_clock, format_duration_ko};
use crate::timeline::build_timeline;
use crate::types::{Chapter, Project, YoutubePack};

pub fn build_youtube_pack(project: &Project) -> YoutubePack {
    let timeline = build_timeline(&project.tracks, &project.images, &project.timeline);
    let overlay_title = {
        let override_title = project.timeline.overlay_title.trim();
        if !override_title.is_empty() {
            override_title.to_string()
        } else if let Some(plan) = &project.plan {
            if !plan.youtube.overlay_title.trim().is_empty() {
                plan.youtube.overlay_title.clone()
            } else {
                "cute happy music".to_string()
            }
        } else {
            "cute happy music".to_string()
        }
    };

    let titles: Vec<String> = match project.plan.as_ref() {
        Some(plan) if !plan.youtube.title_candidates.is_empty() => plan.youtube.title_candidates.clone(),
        _ => vec![format!(
            "{} | 만 2세 키즈 음악",
            if project.theme_ko.trim().is_empty() {
                "키즈 음악"
            } else {
                project.theme_ko.trim()
            }
        )],
    };
    let intro = project
        .plan
        .as_ref()
        .map(|plan| plan.youtube.description_intro_ko.clone())
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| "만 2세 아기와 함께 듣기 좋은 신나고 경쾌한 키즈 음악이에요.".to_string());
    let tags: Vec<String> = project
        .plan
        .as_ref()
        .map(|plan| plan.youtube.tags.clone())
        .unwrap_or_default();
    let pinned_comment = project
        .plan
        .as_ref()
        .map(|plan| plan.youtube.pinned_comment_ko.clone())
        .unwrap_or_default();

    let chapters: Vec<Chapter> = timeline.chapters.clone();
    let chapter_lines: Vec<String> = chapters
        .iter()
        .map(|chapter| format!("{} {}", format_clock(chapter.time_sec), chapter.title_ko))
        .collect();
    let duration_text_ko = format_duration_ko(timeline.total_duration_sec);
    let duration_label = format_clock(timeline.total_duration_sec);

    let mut parts: Vec<String> = Vec::new();
    parts.push(intro.trim().to_string());
    parts.push(format!(
        "⏱ 총 재생 시간: {} ({})",
        format_clock(timeline.total_duration_sec),
        duration_text_ko
    ));
    if !chapter_lines.is_empty() {
        let mut block = String::from("\n🎵 타임스탬프\n");
        block.push_str(&chapter_lines.join("\n"));
        parts.push(block);
    }
    parts.push("\n💙 구독과 좋아요는 큰 힘이 돼요!".to_string());
    if !tags.is_empty() {
        let hashtags: Vec<String> = tags
            .iter()
            .map(|tag| format!("#{}", tag.trim_start_matches('#').split_whitespace().collect::<String>()))
            .collect();
        parts.push(format!("\n{}", hashtags.join(" ")));
    }
    let description = parts.join("\n");
    let tags_line = tags.join(", ");
    let hashtags_line: Vec<String> = tags
        .iter()
        .map(|tag| format!("#{}", tag.trim_start_matches('#').split_whitespace().collect::<String>()))
        .collect();

    YoutubePack {
        overlay_title,
        titles,
        description,
        tags_line,
        hashtags_line: hashtags_line.join(" "),
        pinned_comment,
        chapters,
        duration_sec: timeline.total_duration_sec,
        duration_label,
        duration_text_ko,
        tags,
    }
}

pub fn build_upload_pack_text(project: &Project, pack: &YoutubePack) -> String {
    let mut lines: Vec<String> = Vec::new();
    lines.push(format!("# 유튜브 업로드 패키지 — {}", project.name));
    lines.push(format!(
        "테마: {}",
        if project.theme_ko.is_empty() { "(없음)" } else { &project.theme_ko }
    ));
    lines.push(format!("영상 길이: {} ({})", pack.duration_label, pack.duration_text_ko));
    lines.push(String::new());
    lines.push("## 제목 후보".to_string());
    for (index, title) in pack.titles.iter().enumerate() {
        lines.push(format!("{}. {}", index + 1, title));
    }
    lines.push(String::new());
    lines.push("## 영상 상단 타이틀 (썸네일 공용)".to_string());
    lines.push(pack.overlay_title.clone());
    lines.push(String::new());
    lines.push("## 설명란".to_string());
    lines.push(pack.description.clone());
    lines.push(String::new());
    lines.push("## 태그 (쉼표 구분)".to_string());
    lines.push(pack.tags_line.clone());
    lines.push(String::new());
    lines.push("## 해시태그".to_string());
    lines.push(pack.hashtags_line.clone());
    if !pack.pinned_comment.is_empty() {
        lines.push(String::new());
        lines.push("## 고정 댓글".to_string());
        lines.push(pack.pinned_comment.clone());
    }
    lines.push(String::new());
    lines.join("\n")
}
