// 시간·숫자 포맷 헬퍼 (src/shared/format.ts와 동일 규칙)

pub fn format_clock(total_seconds: f64) -> String {
    let safe = if total_seconds.is_finite() && total_seconds > 0.0 {
        total_seconds.floor() as i64
    } else {
        0
    };
    let hours = safe / 3600;
    let minutes = (safe % 3600) / 60;
    let seconds = safe % 60;
    if hours > 0 {
        format!("{hours}:{minutes:02}:{seconds:02}")
    } else {
        format!("{minutes:02}:{seconds:02}")
    }
}

pub fn format_duration_ko(total_seconds: f64) -> String {
    let safe = if total_seconds.is_finite() && total_seconds > 0.0 {
        total_seconds.round() as i64
    } else {
        0
    };
    if safe < 60 {
        return format!("{safe}초");
    }
    let hours = safe / 3600;
    let minutes = (safe % 3600) / 60;
    let seconds = safe % 60;
    let mut parts: Vec<String> = Vec::new();
    if hours > 0 {
        parts.push(format!("{hours}시간"));
    }
    if minutes > 0 {
        parts.push(format!("{minutes}분"));
    }
    if seconds > 0 && hours == 0 {
        parts.push(format!("{seconds}초"));
    }
    parts.join(" ")
}

pub fn format_bytes(bytes: u64) -> String {
    let units = ["B", "KB", "MB", "GB"];
    let mut value = bytes as f64;
    let mut unit = 0usize;
    while value >= 1024.0 && unit < units.len() - 1 {
        value /= 1024.0;
        unit += 1;
    }
    let rounded = if value >= 100.0 || unit == 0 {
        value.round() as i64
    } else {
        (value * 10.0).round() as i64
    };
    if unit == 0 {
        format!("{rounded} {}", units[unit])
    } else {
        let text = if value >= 100.0 {
            format!("{rounded}")
        } else {
            format!("{}", rounded as f64 / 10.0)
        };
        format!("{text} {}", units[unit])
    }
}

pub fn format_gpu_seconds(seconds: f64) -> String {
    if !seconds.is_finite() || seconds <= 0.0 {
        return "0초".to_string();
    }
    if seconds < 60.0 {
        return format!("{}초", seconds.round() as i64);
    }
    let minutes = (seconds / 60.0).floor() as i64;
    let rest = (seconds % 60.0).round() as i64;
    if rest > 0 {
        format!("{minutes}분 {rest}초")
    } else {
        format!("{minutes}분")
    }
}

/// ACE Music 차감 GPU 초 대략 추정 (10초 곡 실측 36초 → (곡 길이 + 8초) × 2)
pub fn estimate_music_gpu_seconds(seconds: f64) -> i64 {
    let safe = if seconds.is_finite() && seconds > 0.0 {
        seconds
    } else {
        60.0
    };
    ((safe + 8.0) * 2.0).round() as i64
}
