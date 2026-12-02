import type { StageAgent } from '../types.ts';
import {
  NEUTRAL_POSE,
  type AgentAction,
  type AgentPose,
  type FishingStage,
} from './behaviorTypes.ts';

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};

function createBasePose(): AgentPose {
  return {
    lift: 0,
    tilt: 0,
    scaleX: 1,
    scaleY: 1,
    shakeX: 0,
    sit: 0,
    eyes: 'open',
    mouth: 'none',
    blushBoost: 0,
    headTurn: 0,
    tailBoost: 1,
    earPerk: 0,
  };
}

/** 낚시 perform 단계의 시간 구간(ms). 총 11600ms. */
export const FISHING_TIMELINE = {
  DRILL_END: 700,
  WAIT_END: 6200,
  BITE_END: 7500,
  FISH_LEAP_END: 8300,
  RESULT_END: 10800,
  TOTAL: 11600,
} as const;

function computeFishingPose(
  agent: StageAgent,
  action: AgentAction,
  now: number,
  reducedMotion: boolean
): AgentPose {
  if (action.phase !== 'perform') return NEUTRAL_POSE;

  const elapsed = Math.max(0, now - action.phaseStartedAt);
  const sideDir = action.sideDir;
  const usesPond = Boolean(action.usesPond);
  const isCatch = action.seed < 0.75;
  const waterPoint = action.targetPoint ?? {
    x: agent.physics.x + sideDir * 22,
    y: agent.physics.y + 8,
  };

  const pose = createBasePose();
  pose.headTurn = sideDir * 0.36;

  // reducedMotion: 진동·반복 모션 없이 정적인 키 포즈만 표시 (G10)
  if (reducedMotion) {
    const inCatch = elapsed >= FISHING_TIMELINE.BITE_END && elapsed < FISHING_TIMELINE.RESULT_END;
    const stage: FishingStage =
      elapsed < FISHING_TIMELINE.DRILL_END
        ? 'drill'
        : elapsed < FISHING_TIMELINE.WAIT_END
          ? 'wait'
          : elapsed < FISHING_TIMELINE.BITE_END
            ? 'bite'
            : elapsed < FISHING_TIMELINE.RESULT_END
              ? isCatch
                ? 'catch'
                : 'miss'
              : 'pack';
    pose.sit = stage === 'pack' ? 0.35 : 1;
    if (sideDir > 0) pose.armR = -0.5;
    else pose.armL = 0.5;
    if (stage === 'bite') {
      pose.eyes = 'wide';
      pose.emote = { id: 'bang', t: 0.45, sideDir };
    } else if (inCatch && isCatch) {
      pose.eyes = 'happy';
      pose.blushBoost = 0.55;
      pose.emote = { id: action.seed < 0.4 ? 'heart' : 'sparkle', t: 0.45, sideDir };
    } else if (inCatch && !isCatch) {
      pose.eyes = 'closed';
      pose.emote = { id: 'sweat', t: 0.45, sideDir };
    }
    pose.fishing = {
      stage,
      stageT: 0.5,
      waterPoint,
      sideDir,
      rodBend: stage === 'bite' ? 0.65 : 0.16,
      bobberOffset: 0,
      fishArcT: null,
      holdingFish: inCatch && isCatch,
      usesPond,
    };
    return pose;
  }

  if (elapsed < FISHING_TIMELINE.DRILL_END) {
    const stageT = clamp01(elapsed / FISHING_TIMELINE.DRILL_END);
    if (usesPond) {
      pose.sit = smoothstep(0, 1, stageT);
      pose.tilt = sideDir * 0.03 * Math.sin(stageT * Math.PI);
    } else {
      pose.sit = 0.48 * smoothstep(0, 0.45, stageT);
      pose.lift = -Math.abs(Math.sin(stageT * Math.PI * 3)) * 1.4;
      pose.tilt = sideDir * 0.065;
      const digSwing = Math.sin(stageT * Math.PI * 6) * 0.25;
      pose.armL = 0.22 + digSwing;
      pose.armR = -0.22 + digSwing;
    }
    pose.fishing = {
      stage: 'drill',
      stageT,
      waterPoint,
      sideDir,
      rodBend: 0.05,
      bobberOffset: 0,
      fishArcT: null,
      holdingFish: false,
      usesPond,
    };
    return pose;
  }

  if (elapsed < FISHING_TIMELINE.WAIT_END) {
    const stageT = clamp01(
      (elapsed - FISHING_TIMELINE.DRILL_END) /
        (FISHING_TIMELINE.WAIT_END - FISHING_TIMELINE.DRILL_END)
    );
    pose.sit = usesPond ? 1 : 0.48 + 0.52 * smoothstep(0, 0.08, stageT);
    pose.tilt = sideDir * (0.025 + Math.sin(elapsed * 0.0018) * 0.018);
    if (sideDir > 0) pose.armR = -0.52 + Math.sin(elapsed * 0.0022) * 0.04;
    else pose.armL = 0.52 - Math.sin(elapsed * 0.0022) * 0.04;
    pose.fishing = {
      stage: 'wait',
      stageT,
      waterPoint,
      sideDir,
      rodBend: 0.14 + Math.sin(elapsed * 0.0026) * 0.045,
      bobberOffset: Math.sin(elapsed * 0.0032) * 0.85,
      fishArcT: null,
      holdingFish: false,
      usesPond,
    };
    return pose;
  }

  if (elapsed < FISHING_TIMELINE.BITE_END) {
    const stageT = clamp01(
      (elapsed - FISHING_TIMELINE.WAIT_END) /
        (FISHING_TIMELINE.BITE_END - FISHING_TIMELINE.WAIT_END)
    );
    const pull = smoothstep(0, 0.35, stageT);
    pose.sit = 1;
    pose.eyes = 'wide';
    pose.tilt = -sideDir * 0.085 * pull;
    pose.shakeX = Math.sin(elapsed * 0.042) * 0.65 * pull;
    pose.scaleX = 1 - 0.02 * pull;
    pose.scaleY = 1 + 0.025 * pull;
    if (sideDir > 0) pose.armR = -0.52 - 0.28 * pull;
    else pose.armL = 0.52 + 0.28 * pull;
    pose.emote = { id: 'bang', t: stageT, sideDir };
    pose.fishing = {
      stage: 'bite',
      stageT,
      waterPoint,
      sideDir,
      rodBend: 0.35 + 0.55 * Math.sin(stageT * Math.PI * 0.85),
      bobberOffset: 1.7 + Math.sin(elapsed * 0.032) * 0.55,
      fishArcT: null,
      holdingFish: false,
      usesPond,
    };
    return pose;
  }

  if (elapsed < FISHING_TIMELINE.RESULT_END) {
    const stageT = clamp01(
      (elapsed - FISHING_TIMELINE.BITE_END) /
        (FISHING_TIMELINE.RESULT_END - FISHING_TIMELINE.BITE_END)
    );
    pose.sit = 1;
    if (isCatch) {
      const leaping = elapsed < FISHING_TIMELINE.FISH_LEAP_END;
      const fishArcT = leaping
        ? clamp01(
            (elapsed - FISHING_TIMELINE.BITE_END) /
              (FISHING_TIMELINE.FISH_LEAP_END - FISHING_TIMELINE.BITE_END)
          )
        : null;
      const holdingFish = !leaping;
      if (holdingFish) {
        const holdElapsed = elapsed - FISHING_TIMELINE.FISH_LEAP_END;
        const holdT = clamp01(
          holdElapsed / (FISHING_TIMELINE.RESULT_END - FISHING_TIMELINE.FISH_LEAP_END)
        );
        const hop = Math.abs(Math.sin(holdT * Math.PI * 3));
        pose.eyes = 'happy';
        pose.blushBoost = 0.65;
        pose.lift = -hop * 2.1;
        pose.scaleX = 1 + 0.025 * (1 - hop);
        pose.scaleY = 1 - 0.025 * (1 - hop);
        pose.tilt = -sideDir * 0.03;
        pose.emote = {
          id: action.seed < 0.4 ? 'heart' : 'sparkle',
          t: holdT,
          sideDir,
        };
      } else {
        pose.eyes = 'wide';
        pose.blushBoost = 0.25;
        pose.lift = -Math.sin((fishArcT ?? 0) * Math.PI) * 1.8;
        pose.tilt = -sideDir * 0.07 * (1 - (fishArcT ?? 0));
      }
      if (sideDir > 0) pose.armR = -0.62;
      else pose.armL = 0.62;
      pose.fishing = {
        stage: 'catch',
        stageT,
        waterPoint,
        sideDir,
        rodBend: fishArcT !== null ? 0.45 * (1 - fishArcT) : 0.12,
        bobberOffset: 0,
        fishArcT,
        holdingFish,
        usesPond,
      };
      return pose;
    }

    // 꽝(miss) 연출
    pose.tilt = sideDir * 0.055 * smoothstep(0, 0.25, stageT);
    pose.eyes = stageT > 0.18 && stageT < 0.9 ? 'closed' : 'open';
    if (sideDir > 0) pose.armR = -0.32;
    else pose.armL = 0.32;
    pose.emote = { id: 'sweat', t: stageT, sideDir };
    pose.fishing = {
      stage: 'miss',
      stageT,
      waterPoint,
      sideDir,
      rodBend: 0.08,
      bobberOffset: 0,
      fishArcT: null,
      holdingFish: false,
      usesPond,
    };
    return pose;
  }

  // pack (일어나기)
  const packT = clamp01(
    (elapsed - FISHING_TIMELINE.RESULT_END) /
      (FISHING_TIMELINE.TOTAL - FISHING_TIMELINE.RESULT_END)
  );
  pose.sit = 1 - smoothstep(0, 1, packT);
  pose.headTurn = sideDir * 0.36 * (1 - packT);
  pose.fishing = {
    stage: 'pack',
    stageT: packT,
    waterPoint,
    sideDir,
    rodBend: 0.04,
    bobberOffset: 0,
    fishArcT: null,
    holdingFish: false,
    usesPond,
  };
  return pose;
}

/** 현재 개체의 action으로부터 이번 프레임의 AgentPose를 계산한다. */
export function getAgentPose(
  agent: StageAgent,
  now: number,
  reducedMotion: boolean
): AgentPose {
  const action = agent.action;
  if (!action) return NEUTRAL_POSE;

  if (action.id === 'fishing') {
    return computeFishingPose(agent, action, now, reducedMotion);
  }

  if (action.phase === 'recover') return NEUTRAL_POSE;

  const sideDir = action.sideDir;
  const elapsed = Math.max(0, now - action.phaseStartedAt);
  const t = clamp01(action.durationMs > 0 ? elapsed / action.durationMs : 1);

  // move-zoomies: approach 중에는 신난 질주 표정, 도착 perform은 짧은 점프 정지
  if (action.id === 'move-zoomies') {
    const pose = createBasePose();
    if (action.phase === 'approach') {
      pose.eyes = 'happy';
      pose.blushBoost = 0.38;
      pose.tailBoost = reducedMotion ? 1 : 2.3;
      return pose;
    }
    const env = reducedMotion ? 0.65 : Math.sin(t * Math.PI);
    pose.eyes = 'happy';
    pose.blushBoost = 0.5 * env;
    if (!reducedMotion) {
      pose.lift = -env * 2.8;
      pose.scaleX = 1 + 0.04 * (1 - env);
      pose.scaleY = 1 - 0.04 * (1 - env);
      pose.armL = -0.4 * env;
      pose.armR = 0.4 * env;
    }
    return pose;
  }

  if (action.phase !== 'perform') return NEUTRAL_POSE;

  const pose = createBasePose();
  const env = Math.sin(t * Math.PI);

  switch (action.id) {
    case 'idle-yawn': {
      if (reducedMotion) {
        pose.eyes = 'closed';
        pose.mouth = 'open';
        pose.tilt = -sideDir * 0.04;
        pose.scaleX = 0.98;
        pose.scaleY = 1.03;
        return pose;
      }
      pose.eyes = env > 0.18 ? 'closed' : 'open';
      pose.mouth = env > 0.24 ? 'open' : 'none';
      pose.tilt = -sideDir * 0.06 * env;
      pose.scaleX = 1 - 0.03 * env;
      pose.scaleY = 1 + 0.045 * env;
      pose.armL = -0.32 * env;
      pose.armR = 0.32 * env;
      return pose;
    }

    case 'idle-sneeze': {
      if (reducedMotion) {
        pose.eyes = 'closed';
        pose.mouth = 'open';
        pose.tilt = sideDir * 0.055;
        pose.scaleX = 1.03;
        pose.scaleY = 0.97;
        return pose;
      }
      if (t < 0.36) {
        const w = Math.sin((t / 0.36) * Math.PI * 0.5);
        pose.eyes = 'closed';
        pose.tilt = -sideDir * 0.07 * w;
        pose.scaleX = 1 - 0.03 * w;
        pose.scaleY = 1 + 0.04 * w;
      } else if (t < 0.66) {
        const p = Math.sin(((t - 0.36) / 0.3) * Math.PI);
        pose.eyes = 'closed';
        pose.mouth = 'open';
        pose.tilt = sideDir * 0.1 * p;
        pose.lift = -1.6 * p;
        pose.scaleX = 1 + 0.045 * p;
        pose.scaleY = 1 - 0.045 * p;
      } else {
        const settle = 1 - (t - 0.66) / 0.34;
        pose.tilt = sideDir * 0.025 * settle;
      }
      return pose;
    }

    case 'idle-shiver': {
      if (reducedMotion) {
        pose.scaleX = 0.97;
        pose.scaleY = 0.97;
        return pose;
      }
      pose.shakeX = Math.sin(elapsed * 0.042) * 1.15 * env;
      pose.scaleX = 1 - 0.035 * env;
      pose.scaleY = 1 - 0.03 * env;
      pose.armL = 0.24 * env;
      pose.armR = -0.24 * env;
      return pose;
    }

    case 'idle-shake': {
      if (reducedMotion) {
        pose.eyes = 'closed';
        pose.tilt = sideDir * 0.05;
        return pose;
      }
      const wave = Math.sin(elapsed * 0.034);
      pose.shakeX = wave * 1.85 * env;
      pose.tilt = wave * 0.09 * env;
      pose.eyes = env > 0.24 ? 'closed' : 'open';
      return pose;
    }

    case 'idle-sleep': {
      if (reducedMotion) {
        pose.sit = 0.85;
        pose.eyes = 'closed';
        pose.tilt = sideDir * 0.045;
        pose.emote = { id: 'sleep-z', t: 0.45, sideDir };
        return pose;
      }
      const sit = smoothstep(0, 0.14, t) * (1 - smoothstep(0.86, 1, t));
      const breath = Math.sin(elapsed * 0.0024);
      pose.sit = sit * 0.88;
      pose.eyes = sit > 0.3 ? 'closed' : 'open';
      pose.tilt = sideDir * (0.045 + 0.024 * breath) * sit;
      pose.scaleY = 1 + 0.024 * breath * sit;
      pose.scaleX = 1 - 0.015 * breath * sit;
      if (sit > 0.45) {
        pose.emote = { id: 'sleep-z', t: (elapsed * 0.00052) % 1, sideDir };
      }
      return pose;
    }

    case 'idle-giggle': {
      if (reducedMotion) {
        pose.eyes = 'happy';
        pose.blushBoost = 0.65;
        return pose;
      }
      const hop = Math.abs(Math.sin(t * Math.PI * 3)) * env;
      pose.eyes = env > 0.12 ? 'happy' : 'open';
      pose.blushBoost = 0.75 * env;
      pose.lift = -hop * 2.2;
      pose.scaleX = 1 + 0.03 * (1 - hop) * env;
      pose.scaleY = 1 - 0.03 * (1 - hop) * env;
      pose.tilt = Math.sin(t * Math.PI * 3) * 0.05 * env;
      return pose;
    }

    case 'idle-tailwag': {
      if (reducedMotion) {
        pose.eyes = 'happy';
        pose.blushBoost = 0.35;
        return pose;
      }
      pose.tailBoost = 1 + 2.6 * env;
      pose.eyes = env > 0.18 ? 'happy' : 'open';
      pose.blushBoost = 0.38 * env;
      pose.tilt = Math.sin(elapsed * 0.014) * 0.045 * env;
      return pose;
    }

    case 'idle-earflick': {
      if (reducedMotion) {
        pose.earPerk = 0.16;
        pose.headTurn = sideDir * 0.22;
        return pose;
      }
      const p1 = Math.sin(clamp01(t / 0.34) * Math.PI);
      const p2 = Math.sin(clamp01((t - 0.42) / 0.34) * Math.PI);
      pose.earPerk = 0.24 * Math.max(p1, p2 * 0.85);
      pose.headTurn = sideDir * 0.28 * env;
      pose.tilt = sideDir * 0.045 * env;
      return pose;
    }

    case 'idle-sway': {
      if (reducedMotion) {
        pose.eyes = 'happy';
        pose.tilt = sideDir * 0.055;
        return pose;
      }
      const wave = Math.sin(elapsed * 0.0062);
      pose.tilt = wave * 0.095 * env;
      pose.lift = -Math.abs(wave) * 1.4 * env;
      pose.armL = (-0.22 + wave * 0.36) * env;
      pose.armR = (0.22 + wave * 0.36) * env;
      pose.eyes = env > 0.2 ? 'happy' : 'open';
      return pose;
    }

    case 'move-turn': {
      if (reducedMotion) {
        pose.headTurn = sideDir * 0.55;
        return pose;
      }
      pose.headTurn = sideDir * 0.86 * env;
      pose.tilt = sideDir * 0.04 * env;
      return pose;
    }

    case 'snow-catch': {
      if (reducedMotion) {
        pose.mouth = 'o';
        pose.tilt = -sideDir * 0.05;
        return pose;
      }
      if (t < 0.72) {
        const up = Math.sin((t / 0.72) * Math.PI);
        pose.tilt = -sideDir * 0.07 * up;
        pose.headTurn = sideDir * 0.18 * up;
        pose.mouth = up > 0.2 ? 'o' : 'none';
        pose.lift = -0.6 * up;
        pose.armL = -0.22 * up;
        pose.armR = 0.22 * up;
      } else {
        const happyT = (t - 0.72) / 0.28;
        const hop = Math.sin(happyT * Math.PI);
        pose.eyes = 'happy';
        pose.blushBoost = 0.5 * hop;
        pose.lift = -hop * 1.8;
      }
      return pose;
    }

    case 'ping-react': {
      if (reducedMotion) {
        pose.eyes = 'wide';
        pose.emote = { id: 'bang', t: 0.4, sideDir };
        return pose;
      }
      if (t < 0.45) {
        const jump = Math.sin((t / 0.45) * Math.PI);
        pose.lift = -jump * 3.1;
        pose.eyes = 'wide';
        pose.scaleX = 1 - 0.035 * jump;
        pose.scaleY = 1 + 0.045 * jump;
        pose.armL = -0.45 * jump;
        pose.armR = 0.45 * jump;
        pose.tilt = -sideDir * 0.06 * jump;
      } else {
        pose.eyes = t < 0.72 ? 'wide' : 'open';
      }
      pose.emote = { id: 'bang', t, sideDir };
      return pose;
    }
  }
}
