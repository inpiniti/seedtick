// Tauri 데스크탑 앱 엔트리포인트 (Windows: 콘솔 창 숨김)
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    kids_music_studio_lib::run()
}
