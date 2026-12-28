// 클립보드 복사 버튼 — 복사됨 ✓ 피드백 포함

import { useState } from 'react';
import { Button } from './ui.tsx';

export function CopyButton({
  text,
  label = '복사',
  small = false,
  variant = 'secondary',
}: {
  text: string;
  label?: string;
  small?: boolean;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
}) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Button variant={variant} small={small} onClick={() => void copy()} className="copy-btn">
      {copied ? '복사됨 ✓' : label}
    </Button>
  );
}
