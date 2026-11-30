import { useEffect, useState } from 'react';
import { DialogueStage } from './DialogueStage.tsx';
import { SCENES } from './data/scenes.ts';

export default function App() {
  const [sceneIndex, setSceneIndex] = useState(0);
  const [dark, setDark] = useState(
    () => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false
  );

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  const play = SCENES[sceneIndex]!;

  return (
    <div className="dt-app">
      <header className="dt-topbar">
        <div className="dt-brand">
          <span className="dt-brand-mark">고전</span>
          <div>
            <div className="dt-brand-title">이야기 무대</div>
            <div className="dt-brand-sub">동물 배우가 기록된 장면을 재연합니다</div>
          </div>
        </div>
        <button
          type="button"
          className="dt-button dt-button-ghost"
          onClick={() => setDark((value) => !value)}
        >
          {dark ? '밝은 화면' : '어두운 화면'}
        </button>
      </header>

      <nav className="dt-tabs" aria-label="장면 선택">
        {SCENES.map((scene, index) => (
          <button
            key={scene.title}
            type="button"
            className={index === sceneIndex ? 'dt-tab dt-tab-active' : 'dt-tab'}
            onClick={() => setSceneIndex(index)}
          >
            <span className="dt-tab-index">{String(index + 1).padStart(2, '0')}</span>
            {scene.title.split(' — ')[0]}
          </button>
        ))}
      </nav>

      <main className="dt-main">
        <DialogueStage key={sceneIndex} play={play} dark={dark} />
      </main>

      <footer className="dt-footer">
        <span>기록을 바탕으로 한 재연 · 원문과 표현이 다를 수 있습니다</span>
        <span>엔진: @seedtick/dialogue-engine</span>
      </footer>
    </div>
  );
}
