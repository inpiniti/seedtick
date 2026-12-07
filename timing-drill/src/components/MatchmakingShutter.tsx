import { useEffect, useRef, useState } from "react";
import { gsap, motionDuration, prefersReducedMotion } from "../motion/gsapSetup";
import { playSfx } from "../motion/sfx";
import type { ChallengeYears, TimingMode } from "../types";

interface MatchmakingShutterProps {
  active: boolean;
  years: ChallengeYears;
  mode: TimingMode;
}

const MODE_LABEL: Record<TimingMode, string> = {
  "1s": "1초",
  "3s": "3초",
  "5s": "5초",
  manual: "수동",
};

/**
 * 매칭 중 화면을 가리는 블라스트 셔터와 3릴 타임워프 룰렛.
 * API가 빨라도 최소 450ms 연출 비트를 유지해 '타겟 락온' 타격감을 준다.
 */
export function MatchmakingShutter({ active, years, mode }: MatchmakingShutterProps) {
  const [mounted, setMounted] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const topRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const reelsRef = useRef<HTMLDivElement | null>(null);
  const timelineRef = useRef<gsap.core.Timeline | null>(null);
  const startedAtRef = useRef(0);
  const tickTimersRef = useRef<number[]>([]);

  useEffect(() => {
    if (!active) return;
    startedAtRef.current = performance.now();
    setMounted(true);
  }, [active]);

  useEffect(() => {
    if (!mounted) return;
    const root = rootRef.current;
    const top = topRef.current;
    const bottom = bottomRef.current;
    const reels = reelsRef.current;
    if (!root || !top || !bottom || !reels) return;

    timelineRef.current?.kill();
    tickTimersRef.current.forEach((timer) => window.clearTimeout(timer));
    tickTimersRef.current = [];

    if (active) {
      const timeline = gsap.timeline();
      timeline
        .set(root, { autoAlpha: 1 })
        .fromTo(
          [top, bottom],
          { scaleY: 0 },
          { scaleY: 1, duration: motionDuration(0.24), ease: "expo.in" },
          0,
        )
        .fromTo(
          reels,
          { autoAlpha: 0, y: 14 },
          { autoAlpha: 1, y: 0, duration: motionDuration(0.2), ease: "power3.out" },
          0.09,
        )
        .to(
          reels.querySelectorAll(".reel-strip"),
          { y: -120, duration: motionDuration(0.44), ease: "power4.out" },
          0.03,
        );
      timelineRef.current = timeline;
      if (!prefersReducedMotion()) {
        tickTimersRef.current = [0, 120, 250, 370].map((delay) =>
          window.setTimeout(() => playSfx("tick"), delay),
        );
      }
      return () => {
        timeline.kill();
        tickTimersRef.current.forEach((timer) => window.clearTimeout(timer));
        tickTimersRef.current = [];
      };
    }

    const elapsed = performance.now() - startedAtRef.current;
    const wait = Math.max(0, 450 - elapsed) / 1000;
    const timeline = gsap.timeline({ delay: wait });
    timeline
      .to(reels, { autoAlpha: 0, y: -10, duration: motionDuration(0.14), ease: "power2.in" })
      .to(
        [top, bottom],
        { scaleY: 0, duration: motionDuration(0.3), ease: "expo.inOut" },
        "-=0.04",
      )
      .set(root, { autoAlpha: 0 })
      .call(() => setMounted(false));
    timelineRef.current = timeline;
    return () => {
      timeline.kill();
    };
  }, [active, mounted]);

  useEffect(
    () => () => {
      timelineRef.current?.kill();
      tickTimersRef.current.forEach((timer) => window.clearTimeout(timer));
    },
    [],
  );

  if (!mounted) return null;

  const syncBars = years * 250;
  return (
    <div className="match-shutter" ref={rootRef} aria-hidden="true">
      <div className="shutter-panel shutter-top" ref={topRef} />
      <div className="shutter-panel shutter-bottom" ref={bottomRef} />
      <div className="shutter-reels" ref={reelsRef}>
        <div className="shutter-reels-title">TARGET LOCK</div>
        <div className="shutter-reel-row">
          <div className="reel-window">
            <div className="reel-strip">
              <span>MARKET · US</span>
              <span>MARKET · KR</span>
              <span>MARKET · JP</span>
              <span>MARKET · EU</span>
              <span className="reel-final">TARGET LOCKED</span>
            </div>
          </div>
          <div className="reel-window">
            <div className="reel-strip">
              <span>ERA · 1999</span>
              <span>ERA · 2008</span>
              <span>ERA · 2018</span>
              <span>ERA · ???? </span>
              <span className="reel-final">TIME WARP READY</span>
            </div>
          </div>
          <div className="reel-window">
            <div className="reel-strip">
              <span>SYNC · 000봉</span>
              <span>SYNC · {Math.round(syncBars / 4)}봉</span>
              <span>SYNC · {Math.round(syncBars / 2)}봉</span>
              <span>SYNC · {syncBars - 1}봉</span>
              <span className="reel-final">
                {syncBars.toLocaleString("ko-KR")}봉 · {MODE_LABEL[mode]}
              </span>
            </div>
          </div>
        </div>
        <div className="shutter-lock-line">
          <i />
          <span>랜덤 종목 · 랜덤 시점 동기화 중</span>
          <i />
        </div>
      </div>
    </div>
  );
}
