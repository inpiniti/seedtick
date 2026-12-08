import { ChevronLeft } from "lucide-react";
import { spawnButtonRipple } from "../motion/buttonRipple";

interface BackButtonProps {
  label: string;
  onClick: () => void;
}

/** 독립 화면(순위표·기록·공개 통계) 상단 좌측의 뒤로가기. 텍스트 없이 셰브론 아이콘만 보여주되 라벨은 유지한다. */
export function BackButton({ label, onClick }: BackButtonProps) {
  return (
    <button
      type="button"
      className="back-button"
      onPointerDown={(event) =>
        spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)
      }
      onClick={onClick}
      aria-label={label}
      title={label}
    >
      <ChevronLeft size={18} aria-hidden="true" />
    </button>
  );
}
