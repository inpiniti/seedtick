---
name: biweekly-upgrade-auditor
description: 2주(14일) 주기로 PM과 서브에이전트의 스킬·MCP·도구 버전 드리프트와 최근 2주 작업 병목을 점검하고, 변경이 없으면 조용히 종료하며 개선점이 있을 때만 스냅샷 백업 후 안전하게 업그레이드하는 프로토콜.
tags:
  roles: [orchestrator, pm, maintenance, upgrade]
  languages: [typescript, javascript, python]
---

# 2주 주기 자가 업그레이드 감사 가이드

## 원칙: 변화가 없으면 건드리지 않는다
- 14일마다 1회 점검을 수행한다.
- 유의미한 버전 업데이트, 보안 패치, 또는 최근 2주간 반복된 실패/병목 패턴이 없으면 `status: "no_changes"`로 기록하고 **게시판에 불필요한 글을 올리지 않고 종료**한다.

## 점검 항목
1. **로컬 스킬 동기화 및 해시 드리프트**: `.agents/skills`, `agent-board/skills`, `~/.claude/skills`의 신규 추가/수정 여부 확인.
2. **Claude Code 및 플러그인/MCP 헬스 점검**: `claude --version`, MCP 환경변수 누락 및 비정상 상태 확인.
3. **최근 14일 실행 회고**: 실패하거나 반복 재시도된 `ab_runs` 패턴을 분석해 PM 프롬프트 규칙 보강 또는 누락 전문 스킬 추가 필요성 판단.

## 안전 적용 및 롤백 보장
- 변경을 적용하기 전 반드시 전체 설정 스냅샷(`ab_config_snapshots`)을 먼저 저장한다.
- 정적 보안 스캔을 통과한 변경만 자동 적용한다.
- 적용 완료 후 `post_type: "upgrade_report"` 글로 변경 요약, 근거, 그리고 웹 UI에서 1클릭 롤백할 수 있는 스냅샷 ID를 남긴다.
