// Tauri 빌드 스크립트 — 번들 리소스로 넣을 FFmpeg 바이너리를 node_modules/ffmpeg-static에서 복사한다.
// (큰 바이너리는 git에 커밋하지 않고 설치 시 자동 준비)

use std::path::PathBuf;

fn main() {
    let manifest_dir = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
    let project_root = manifest_dir.parent().map(|p| p.to_path_buf()).unwrap_or_default();
    let name = if cfg!(windows) { "ffmpeg.exe" } else { "ffmpeg" };
    let source = project_root.join("node_modules").join("ffmpeg-static").join(name);
    let dest_dir = manifest_dir.join("resources");
    let dest = dest_dir.join(name);
    if source.is_file() && !dest.is_file() {
        let _ = std::fs::create_dir_all(&dest_dir);
        let _ = std::fs::copy(&source, &dest);
    }
    println!("cargo:rerun-if-changed={}", source.display());
    tauri_build::build()
}
