// 설정 모달 — 게이트웨이 주소·시크릿을 .env 없이 화면에서 입력해 로컬(data/settings.json)에 저장한다.
// 시크릿은 저장 후 마스킹된 끝 4자리만 다시 보여주고, 전체 값은 브라우저로 다시 내려오지 않는다.

import { useEffect, useRef, useState } from 'react';
import type { PublicSettings } from '../../shared/types.ts';
import { api, ApiError } from '../api.ts';
import { Button, Field, StatusPill } from './ui.tsx';

interface Props {
  open: boolean;
  settings: PublicSettings | null;
  onClose: () => void;
  onSaved: (settings: PublicSettings) => void;
  onToast: (message: string) => void;
}

export function SettingsModal({ open, settings, onClose, onSaved, onToast }: Props) {
  const [gatewayUrl, setGatewayUrl] = useState('');
  const [secret, setSecret] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<string | null>(null);
  const firstInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setGatewayUrl(settings?.gatewayUrl ?? '');
    setSecret('');
    setShowSecret(false);
    setError(null);
    setTestResult(null);
    const timer = setTimeout(() => firstInputRef.current?.focus(), 50);
    return () => clearTimeout(timer);
  }, [open, settings?.gatewayUrl]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const secretConfigured = Boolean(settings?.secretConfigured);

  const save = async (options: { clearSecret?: boolean } = {}) => {
    setSaving(true);
    setError(null);
    setTestResult(null);
    try {
      const body: { gatewayUrl?: string | null; gatewaySecret?: string | null } = {};
      const trimmedUrl = gatewayUrl.trim();
      if (trimmedUrl && trimmedUrl !== settings?.gatewayUrl) body.gatewayUrl = trimmedUrl;
      if (options.clearSecret) body.gatewaySecret = null;
      else if (secret.trim()) body.gatewaySecret = secret.trim();
      const result = await api.saveSettings(body);
      onSaved(result.settings);
      setSecret('');
      onToast(options.clearSecret ? '저장한 시크릿을 지웠어요' : '설정을 저장했어요');
      if (!options.clearSecret) onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '설정을 저장하지 못했어요.');
    } finally {
      setSaving(false);
    }
  };

  const testConnection = async () => {
    setTesting(true);
    setError(null);
    setTestResult(null);
    try {
      // 아직 저장하지 않은 입력값이 있으면 먼저 저장하고 테스트한다.
      const trimmedUrl = gatewayUrl.trim();
      if ((trimmedUrl && trimmedUrl !== settings?.gatewayUrl) || secret.trim()) {
        const body: { gatewayUrl?: string; gatewaySecret?: string } = {};
        if (trimmedUrl && trimmedUrl !== settings?.gatewayUrl) body.gatewayUrl = trimmedUrl;
        if (secret.trim()) body.gatewaySecret = secret.trim();
        const saved = await api.saveSettings(body);
        onSaved(saved.settings);
        setSecret('');
      }
      const result = await api.testSettings();
      setTestResult(
        `연결됐어요 · ZeroGPU ${Math.round(result.quota.total_remaining_seconds)}초 남음 · 키 ${result.quota.available_key_count}/${result.quota.key_count}개 사용 가능`
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '게이트웨이 연결을 확인하지 못했어요.');
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <div className="modal-card" role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <div className="modal-head">
          <div>
            <h3 id="settings-title">설정</h3>
            <p className="help-text">게이트웨이 주소와 시크릿을 화면에서 입력해요. 이 PC의 data/settings.json에만 저장돼요.</p>
          </div>
          <Button variant="ghost" small onClick={onClose} aria-label="닫기">
            닫기
          </Button>
        </div>

        <div className="modal-body">
          <div className="settings-status">
            <StatusPill tone={secretConfigured ? 'green' : 'orange'}>
              {secretConfigured ? '시크릿 설정됨' : '시크릿 없음'}
            </StatusPill>
            {settings && (
              <span className="help-text">
                현재 출처: {settings.secretSource === 'settings' ? '화면에서 저장' : settings.secretSource === 'env' ? '.env 환경변수' : '없음'}
                {secretConfigured && settings.secretMasked ? ` (${settings.secretMasked})` : ''}
              </span>
            )}
          </div>

          <Field label="게이트웨이 주소" hint="Reportist AI Gateway 루트 주소예요 (/v1 제외).">
            <input
              ref={firstInputRef}
              className="input"
              value={gatewayUrl}
              onChange={(event) => setGatewayUrl(event.target.value)}
              placeholder="https://younginpiniti-ai-gateway.hf.space"
              autoComplete="off"
              spellCheck={false}
            />
          </Field>

          <Field
            label="게이트웨이 시크릿"
            hint={
              secretConfigured
                ? '이미 시크릿이 설정돼 있어요. 바꾸려면 새 값을 입력하고, 비워 두면 그대로 유지해요.'
                : '게이트웨이 GATEWAY_SECRET과 같은 값이에요.'
            }
          >
            <div className="secret-input-row">
              <input
                className="input"
                type={showSecret ? 'text' : 'password'}
                value={secret}
                onChange={(event) => setSecret(event.target.value)}
                placeholder={secretConfigured ? `${settings?.secretMasked ?? '••••••••'} (바꾸려면 새 값 입력)` : '시크릿을 붙여넣어 주세요'}
                autoComplete="off"
                spellCheck={false}
              />
              <Button variant="secondary" small onClick={() => setShowSecret((value) => !value)}>
                {showSecret ? '숨기기' : '보기'}
              </Button>
            </div>
          </Field>

          {testResult && <div className="settings-ok">{testResult}</div>}
          {error && <div className="track-error">{error}</div>}
        </div>

        <div className="modal-foot">
          {secretConfigured && settings?.secretSource === 'settings' && (
            <Button
              variant="ghost"
              small
              loading={saving}
              onClick={() => {
                if (window.confirm('화면에서 저장한 시크릿을 지울까요? .env에 시크릿이 있으면 그 값으로 돌아가요.')) {
                  void save({ clearSecret: true });
                }
              }}
            >
              저장한 시크릿 지우기
            </Button>
          )}
          <span className="spacer" />
          <Button variant="secondary" loading={testing} onClick={() => void testConnection()}>
            연결 테스트
          </Button>
          <Button variant="primary" loading={saving} onClick={() => void save()}>
            저장하기
          </Button>
        </div>
      </div>
    </div>
  );
}
