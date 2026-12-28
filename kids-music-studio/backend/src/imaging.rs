// 이미지 처리 — @napi-rs/canvas를 대체한다.
// ① cover 크롭(16:9) + 상단 타이틀 오버레이 프레임 합성
// ② 1280×720 유튜브 썸네일(타이틀 + 파스텔 음표 + 길이 배지)
// 텍스트는 ab_glyph + fontdb(시스템 폰트)로 직접 래스터화한다.

use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Mutex};

use ab_glyph::{Font, FontArc, FontVec, PxScale, ScaleFont};
use image::{DynamicImage, Rgba, RgbaImage};

use crate::presets::{THUMBNAIL_HEIGHT, THUMBNAIL_WIDTH};

const TITLE_COLOR: [u8; 4] = [255, 246, 214, 255]; // #fff6d6
const TITLE_STROKE: [u8; 4] = [107, 74, 43, 255]; // #6b4a2b
const NOTE_COLORS: [[u8; 4]; 5] = [
    [255, 179, 199, 255], // #ffb3c7
    [168, 216, 255, 255], // #a8d8ff
    [255, 224, 138, 255], // #ffe08a
    [184, 240, 198, 255], // #b8f0c6
    [217, 194, 255, 255], // #d9c2ff
];
const ACCENT_NOTES: [char; 4] = ['♪', '♫', '♩', '♬'];

pub fn read_image_size(bytes: &[u8]) -> Option<(u32, u32)> {
    let image = image::load_from_memory(bytes).ok()?;
    Some((image.width(), image.height()))
}

/// 16:9 cover 크롭: 이미지가 대상 영역을 꽉 채우도록 확대 후 중앙 크롭.
pub fn cover_resize(source: &DynamicImage, width: u32, height: u32) -> RgbaImage {
    let (sw, sh) = (source.width() as f64, source.height() as f64);
    let (dw, dh) = (width as f64, height as f64);
    let scale = (dw / sw).max(dh / sh);
    let resized_w = (sw * scale).round().max(1.0) as u32;
    let resized_h = (sh * scale).round().max(1.0) as u32;
    let resized = source.resize_exact(resized_w, resized_h, image::imageops::FilterType::Lanczos3).to_rgba8();
    let offset_x = (resized_w.saturating_sub(width)) / 2;
    let offset_y = (resized_h.saturating_sub(height)) / 2;
    let mut canvas = RgbaImage::from_pixel(width, height, Rgba([253, 246, 227, 255]));
    image::imageops::overlay(
        &mut canvas,
        &resized,
        -(offset_x as i64),
        -(offset_y as i64),
    );
    canvas
}

// ---------------------------------------------------------------------------
// 폰트 로딩 (시스템 폰트 캐시)
// ---------------------------------------------------------------------------

pub struct FontCache {
    db: fontdb::Database,
}

impl FontCache {
    pub fn new() -> Self {
        let mut db = fontdb::Database::new();
        db.load_system_fonts();
        FontCache { db }
    }

    /// 우선순위 폰트 패밀리 목록에서 첫 번째로 찾은 폰트를 로드한다.
    pub fn load_family(&self, families: &[&str]) -> Option<FontArc> {
        for family in families {
            let query = fontdb::Query {
                families: &[fontdb::Family::Name(family)],
                ..Default::default()
            };
            if let Some(id) = self.db.query(&query) {
                if let Some(font) = self.font_from_id(id) {
                    return Some(font);
                }
            }
        }
        let id = self.db.faces().next().map(|face| face.id)?;
        self.font_from_id(id)
    }

    /// 지정한 글자를 실제로 가진 폰트를 우선순위 목록에서 찾는다(한글·기호 폴백용).
    pub fn load_for_char(&self, families: &[&str], ch: char) -> Option<FontArc> {
        for family in families {
            let query = fontdb::Query {
                families: &[fontdb::Family::Name(family)],
                ..Default::default()
            };
            if let Some(id) = self.db.query(&query) {
                if let Some(font) = self.font_from_id(id) {
                    if glyph_present(&font, ch) {
                        return Some(font);
                    }
                }
            }
        }
        // 시스템의 모든 폰트에서 글자를 가진 것을 찾는다
        for face in self.db.faces() {
            if let Some(font) = self.font_from_id(face.id) {
                if glyph_present(&font, ch) {
                    return Some(font);
                }
            }
        }
        None
    }

    fn font_from_id(&self, id: fontdb::ID) -> Option<FontArc> {
        let face = self.db.face(id)?;
        match &face.source {
            fontdb::Source::File(path) => {
                let data = std::fs::read(path).ok()?;
                FontVec::try_from_vec(data).ok().map(FontArc::new)
            }
            fontdb::Source::Binary(data) => {
                let bytes: Vec<u8> = data.as_ref().as_ref().to_vec();
                FontVec::try_from_vec(bytes).ok().map(FontArc::new)
            }
            fontdb::Source::SharedFile(_path, data) => {
                let bytes: Vec<u8> = data.as_ref().as_ref().to_vec();
                FontVec::try_from_vec(bytes).ok().map(FontArc::new)
            }
        }
    }
}

fn glyph_present(font: &FontArc, ch: char) -> bool {
    if ch.is_whitespace() {
        return true;
    }
    let glyph_id = font.glyph_id(ch);
    // ab_glyph는 없는 글자에 .notdef(id 0)를 돌려준다
    glyph_id.0 != 0
}

static FONT_CACHE: std::sync::OnceLock<Arc<Mutex<FontCache>>> = std::sync::OnceLock::new();

fn font_cache() -> Arc<Mutex<FontCache>> {
    FONT_CACHE
        .get_or_init(|| Arc::new(Mutex::new(FontCache::new())))
        .clone()
}

const TITLE_FAMILIES: &[&str] = &[
    "Arial Rounded MT Bold",
    "Nunito",
    "Segoe UI",
    "Apple SD Gothic Neo",
    "Malgun Gothic",
    "Helvetica",
    "Arial",
    "DejaVu Sans",
];

const LABEL_FAMILIES: &[&str] = &[
    "Segoe UI",
    "Apple SD Gothic Neo",
    "Malgun Gothic",
    "Helvetica",
    "Arial",
    "DejaVu Sans",
];

/// 텍스트에 필요한 글리프를 다 가진 폰트 체인(기본 폰트 + 글자별 폴백)을 준비한다.
/// 반환: (기본 폰트, 글자별 폰트 맵)
fn resolve_fonts(base_families: &[&str], text: &str) -> Option<(FontArc, HashMap<char, FontArc>)> {
    let cache = font_cache();
    let guard = cache.lock().ok()?;
    let base = guard.load_family(base_families)?;
    let mut fallbacks: HashMap<char, FontArc> = HashMap::new();
    for ch in text.chars() {
        if glyph_present(&base, ch) {
            continue;
        }
        if let Some(font) = guard.load_for_char(base_families, ch) {
            fallbacks.insert(ch, font);
        }
    }
    Some((base, fallbacks))
}

// ---------------------------------------------------------------------------
// 텍스트 래스터화 (ab_glyph)
// ---------------------------------------------------------------------------

fn font_for_char<'a>(base: &'a FontArc, fallbacks: &'a HashMap<char, FontArc>, ch: char) -> &'a FontArc {
    fallbacks.get(&ch).unwrap_or(base)
}

fn measure_text_with(base: &FontArc, fallbacks: &HashMap<char, FontArc>, text: &str, size_px: f32) -> f32 {
    let mut width = 0.0_f32;
    let mut prev: Option<ab_glyph::GlyphId> = None;
    let mut prev_font_is_base = true;
    for ch in text.chars() {
        let font = font_for_char(base, fallbacks, ch);
        let is_base = std::ptr::eq(font, base);
        let scaled = font.as_scaled(PxScale::from(size_px));
        let glyph_id = scaled.glyph_id(ch);
        if let Some(prev_id) = prev {
            if prev_font_is_base && is_base {
                width += scaled.kern(prev_id, glyph_id);
            }
        }
        width += scaled.h_advance(glyph_id);
        prev = Some(glyph_id);
        prev_font_is_base = is_base;
    }
    width
}

/// 텍스트를 (center_x, center_y) 기준으로 그린다. 외곽선(stroke)은 글리프를 원형으로
/// 여러 번 offset해 그려 만든다(ab_glyph에는 stroke가 없음).
fn draw_text_line(
    canvas: &mut RgbaImage,
    base: &FontArc,
    fallbacks: &HashMap<char, FontArc>,
    text: &str,
    center_x: f32,
    center_y: f32,
    size_px: f32,
    fill: [u8; 4],
    stroke: Option<([u8; 4], f32)>,
) {
    let width = measure_text_with(base, fallbacks, text, size_px);
    let base_scaled = base.as_scaled(PxScale::from(size_px));
    let ascent = base_scaled.ascent();
    let descent = base_scaled.descent();
    let height = ascent - descent;
    let baseline_x = center_x - width / 2.0;
    let baseline_y = center_y - height / 2.0 + ascent;

    // 글리프 배치: (폰트, glyph_id, x, advance)
    let mut placed: Vec<(&FontArc, ab_glyph::GlyphId, f32)> = Vec::new();
    let mut cursor_x = baseline_x;
    let mut prev: Option<ab_glyph::GlyphId> = None;
    let mut prev_font_is_base = true;
    for ch in text.chars() {
        let font = font_for_char(base, fallbacks, ch);
        let is_base = std::ptr::eq(font, base);
        let scaled = font.as_scaled(PxScale::from(size_px));
        let glyph_id = scaled.glyph_id(ch);
        if let Some(prev_id) = prev {
            if prev_font_is_base && is_base {
                cursor_x += scaled.kern(prev_id, glyph_id);
            }
        }
        let advance = scaled.h_advance(glyph_id);
        placed.push((font, glyph_id, cursor_x));
        cursor_x += advance;
        prev = Some(glyph_id);
        prev_font_is_base = is_base;
    }

    let render_pass = |canvas: &mut RgbaImage, offset_x: f32, offset_y: f32, color: [u8; 4]| {
        for (font, glyph_id, x) in &placed {
            let glyph = glyph_id.with_scale_and_position(
                PxScale::from(size_px),
                ab_glyph::point(*x + offset_x, baseline_y + offset_y),
            );
            if let Some(outlined) = font.outline_glyph(glyph) {
                let bounds = outlined.px_bounds();
                outlined.draw(|gx, gy, coverage| {
                    if coverage <= 0.0 {
                        return;
                    }
                    let px = bounds.min.x as i64 + gx as i64;
                    let py = bounds.min.y as i64 + gy as i64;
                    if px < 0 || py < 0 || px >= canvas.width() as i64 || py >= canvas.height() as i64 {
                        return;
                    }
                    blend_pixel(canvas, px as u32, py as u32, color, coverage);
                });
            }
        }
    };

    if let Some((stroke_color, stroke_width)) = stroke {
        let steps = 16;
        let radius = (stroke_width / 2.0).max(1.0);
        for i in 0..steps {
            let angle = std::f32::consts::TAU * (i as f32) / (steps as f32);
            render_pass(canvas, angle.cos() * radius, angle.sin() * radius, stroke_color);
        }
    }
    render_pass(canvas, 0.0, 0.0, fill);
}

fn blend_pixel(canvas: &mut RgbaImage, x: u32, y: u32, color: [u8; 4], coverage: f32) {
    let alpha = (color[3] as f32 / 255.0) * coverage.clamp(0.0, 1.0);
    if alpha <= 0.0 {
        return;
    }
    let dst = canvas.get_pixel(x, y).0;
    let inv = 1.0 - alpha;
    let out = [
        (color[0] as f32 * alpha + dst[0] as f32 * inv).round() as u8,
        (color[1] as f32 * alpha + dst[1] as f32 * inv).round() as u8,
        (color[2] as f32 * alpha + dst[2] as f32 * inv).round() as u8,
        ((alpha + (dst[3] as f32 / 255.0) * inv).clamp(0.0, 1.0) * 255.0).round() as u8,
    ];
    canvas.put_pixel(x, y, Rgba(out));
}

fn fill_rounded_rect(canvas: &mut RgbaImage, x: i64, y: i64, width: u32, height: u32, radius: u32, color: [u8; 4]) {
    let r = radius.min(width / 2).min(height / 2) as i64;
    let alpha = color[3] as f32 / 255.0;
    for py in 0..height as i64 {
        for px in 0..width as i64 {
            let cx = x + px;
            let cy = y + py;
            if cx < 0 || cy < 0 || cx >= canvas.width() as i64 || cy >= canvas.height() as i64 {
                continue;
            }
            // 모서리 원형 판정
            let dx = if px < r {
                r - px
            } else if px >= width as i64 - r {
                px - (width as i64 - r - 1)
            } else {
                0
            };
            let dy = if py < r {
                r - py
            } else if py >= height as i64 - r {
                py - (height as i64 - r - 1)
            } else {
                0
            };
            if dx > 0 && dy > 0 && dx * dx + dy * dy > r * r {
                continue;
            }
            blend_pixel(canvas, cx as u32, cy as u32, color, alpha);
        }
    }
}

// ---------------------------------------------------------------------------
// 프레임 합성 (영상 렌더용)
// ---------------------------------------------------------------------------

pub fn compose_frame(
    image_path: &Path,
    output_path: &Path,
    width: u32,
    height: u32,
    title: &str,
) -> Result<(), String> {
    let bytes = std::fs::read(image_path).map_err(|e| format!("이미지를 읽지 못했어요: {e}"))?;
    let source = image::load_from_memory(&bytes).map_err(|e| format!("이미지를 해석하지 못했어요: {e}"))?;
    let mut canvas = cover_resize(&source, width, height);

    let title = title.trim();
    if !title.is_empty() {
        // 상단 가독성용 부드러운 밝은 그라데이션
        let gradient_height = (height as f32 * 0.34).round() as u32;
        for y in 0..gradient_height {
            let t = y as f32 / gradient_height as f32;
            let alpha = 0.26 * (1.0 - t);
            for x in 0..width {
                blend_pixel(&mut canvas, x, y, [255, 255, 255, 255], alpha);
            }
        }
        if let Some((font, fallbacks)) = resolve_fonts(TITLE_FAMILIES, title) {
            let max_width = width as f32 * 0.84;
            let mut font_size = (height as f32 * 0.1).round().max(28.0);
            while font_size > 28.0 && measure_text_with(&font, &fallbacks, title, font_size) > max_width {
                font_size -= 2.0;
            }
            let y = (font_size * 0.55 + height as f32 * 0.03).max(height as f32 * 0.11);
            draw_text_line(&mut canvas, &font, &fallbacks, title, width as f32 / 2.0, y, font_size, [255, 253, 245, 255], Some((TITLE_STROKE, font_size * 0.12)));
            draw_text_line(&mut canvas, &font, &fallbacks, title, width as f32 / 2.0, y, font_size, TITLE_COLOR, Some((TITLE_STROKE, font_size * 0.1)));
        }
    }

    let _ = std::fs::create_dir_all(output_path.parent().unwrap_or_else(|| Path::new(".")));
    canvas
        .save(output_path)
        .map_err(|e| format!("프레임 PNG를 저장하지 못했어요: {e}"))?;
    Ok(())
}

// ---------------------------------------------------------------------------
// 썸네일 합성 (1280×720)
// ---------------------------------------------------------------------------

pub fn render_thumbnail_png(
    image_path: &Path,
    output_path: &Path,
    title: &str,
    duration_label: Option<&str>,
) -> Result<Vec<u8>, String> {
    let bytes = std::fs::read(image_path).map_err(|e| format!("이미지를 읽지 못했어요: {e}"))?;
    let source = image::load_from_memory(&bytes).map_err(|e| format!("이미지를 해석하지 못했어요: {e}"))?;
    let mut canvas = cover_resize(&source, THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT);
    let width = THUMBNAIL_WIDTH as f32;
    let height = THUMBNAIL_HEIGHT as f32;

    // 상단 부드러운 그라데이션
    let gradient_height = (height * 0.5) as u32;
    for y in 0..gradient_height {
        let t = y as f32 / gradient_height as f32;
        let alpha = 0.34 * (1.0 - t);
        for x in 0..THUMBNAIL_WIDTH {
            blend_pixel(&mut canvas, x, y, [255, 255, 255, 255], alpha);
        }
    }

    // 파스텔 음표 장식
    let note_families = ["Segoe UI Symbol", "Apple Symbols", "Noto Sans Symbols", "Arial Unicode MS", "Segoe UI", "Arial"];
    if let Some((note_font, note_fallbacks)) = resolve_fonts(&note_families, &ACCENT_NOTES.iter().collect::<String>()) {
        let notes = [
            (width * 0.06, height * 0.62, 84.0, 0usize, -0.22_f32),
            (width * 0.91, height * 0.34, 76.0, 1, 0.2),
            (width * 0.84, height * 0.78, 64.0, 2, -0.12),
            (width * 0.12, height * 0.86, 58.0, 3, 0.16),
            (width * 0.76, height * 0.58, 50.0, 4, 0.1),
        ];
        for (i, (x, y, size, color_index, _rot)) in notes.iter().enumerate() {
            let note = ACCENT_NOTES[i % ACCENT_NOTES.len()].to_string();
            let color = NOTE_COLORS[*color_index];
            // 회전 대신 위치만 유지(가독성 위주) — 외곽선 흰색 + 채움 파스텔
            draw_text_line(&mut canvas, &note_font, &note_fallbacks, &note, *x, *y, *size, [255, 255, 255, 235], Some(([255, 255, 255, 235], size * 0.16)));
            draw_text_line(&mut canvas, &note_font, &note_fallbacks, &note, *x, *y, *size, color, Some(([255, 255, 255, 235], size * 0.12)));
        }
    }

    // 상단 타이틀
    if !title.trim().is_empty() {
        if let Some((font, fallbacks)) = resolve_fonts(TITLE_FAMILIES, title) {
            let max_width = width * 0.84;
            let mut font_size = 108.0_f32;
            while font_size >= 44.0 && measure_text_with(&font, &fallbacks, title, font_size) > max_width {
                font_size -= 4.0;
            }
            let y = (font_size * 0.55 + 18.0).max(118.0);
            draw_text_line(&mut canvas, &font, &fallbacks, title, width / 2.0, y, font_size, TITLE_COLOR, Some((TITLE_STROKE, font_size * 0.14)));
            draw_text_line(&mut canvas, &font, &fallbacks, title, width / 2.0, y, font_size, TITLE_COLOR, Some(([255, 253, 245, 255], font_size * 0.06)));
        }
    }

    // 우측 하단 길이 배지
    if let Some(label) = duration_label.filter(|l| !l.trim().is_empty()) {
        if let Some((font, fallbacks)) = resolve_fonts(LABEL_FAMILIES, label) {
            let font_size = 40.0_f32;
            let text_width = measure_text_with(&font, &fallbacks, label, font_size);
            let padding_x = 22.0_f32;
            let badge_width = (text_width + padding_x * 2.0).round() as u32;
            let badge_height = (font_size + 24.0).round() as u32;
            let x = THUMBNAIL_WIDTH as i64 - badge_width as i64 - 34;
            let y = THUMBNAIL_HEIGHT as i64 - badge_height as i64 - 30;
            fill_rounded_rect(&mut canvas, x, y, badge_width, badge_height, 16, [25, 31, 40, 209]);
            draw_text_line(
                &mut canvas,
                &font,
                &fallbacks,
                label,
                x as f32 + badge_width as f32 / 2.0,
                y as f32 + badge_height as f32 / 2.0,
                font_size,
                [255, 255, 255, 255],
                None,
            );
        }
    }

    let _ = std::fs::create_dir_all(output_path.parent().unwrap_or_else(|| Path::new(".")));
    canvas
        .save(output_path)
        .map_err(|e| format!("썸네일을 저장하지 못했어요: {e}"))?;
    std::fs::read(output_path).map_err(|e| format!("썸네일을 읽지 못했어요: {e}"))
}
