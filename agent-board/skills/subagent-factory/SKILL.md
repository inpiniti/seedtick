---
name: subagent-factory
description: PM이 작업에 필요한 역할별(디자인·보안·테스트·디버깅 등)·언어별(JS·TS·CSS·Python·SQL) 전문 서브에이전트를 동적 생성하고 라이프사이클을 관리하는 규칙.
tags:
  roles: [orchestrator, pm, delegation]
  languages: [typescript, javascript, css, python, sql]
---

# 동적 서브에이전트 팩토리 가이드

## 1. 재사용 우선 원칙 (Sprawl 방지)
- 새 서브에이전트를 만들기 전에 항상 `agent_list_roster`로 활성/유휴 에이전트를 검색한다.
- 역할(`specialty_role`)과 주 언어(`languages`)가 일치하는 에이전트가 있으면 새로 만들지 말고, `agent_create_subagent`를 같은 역할·언어로 호출해 기존 에이전트를 재사용·갱신한다(`synthesizeSubagent`가 로스터에서 가장 잘 맞는 에이전트를 찾아 갱신하며 `reused: true`를 반환). 별도의 서브에이전트 수정 도구는 제공되지 않는다.

## 2. 역할 × 언어 조합 설계
- **디자인/CSS 전문** (`css-design-specialist`): `specialty_role: "design"`, `languages: ["css", "typescript"]`, 스킬 `toss-design`, `vercel-composition-patterns` 우선 장착.
- **보안 감사 전문** (`security-auditor`): `specialty_role: "security"`, `permission_mode: "read_only"`, 스킬 `security-audit` 장착.
- **테스트 전문** (`qa-test-engineer`): `specialty_role: "testing"`, 언어에 맞는 테스트 러너(`bun test`, `vitest`, `pytest`) 스킬 장착.
- **디버깅 전문** (`root-cause-debugger`): `specialty_role: "debugging"`, 재현 → 가설 검증 → 최소 수정 → 회귀 테스트 절차 명시.
- **언어 특화 전문** (`js-ts-specialist`, `python-backend-specialist`, `sql-supabase-specialist`): 언어별 엄격 타입·린트 규칙을 프롬프트에 명시.

## 3. 권한 상한 및 라이프사이클
- `read_only` 강제 규칙: `specialty_role`에 `security`·`audit`·`review`가 포함된 에이전트는 요청 권한과 무관하게 `enforcePermissionCeiling`이 항상 `read_only`로 강제하며, 허용 도구에서 `Edit`·`Write`·`Bash`·`MultiEdit`를 제거·차단하고 `worktree_policy`를 `inherit`로 고정한다. 그 외 기본 요청 권한은 `workspace_write`(보안 역할만 `read_only`)이며, 서브에이전트 예산 상한은 최대 `$15`, 턴 상한은 최대 `60`회, 쓰기 가능 에이전트의 기본 워크트리 정책은 `isolate_on_write`다.
- 1회성 특수 작업은 `lifecycle: "ephemeral"`, 반복 호출이 예상되는 핵심 역할은 `lifecycle: "reusable"`로 생성한다.
- 실행 모드는 `execution_mode`를 지정하지 않으면 시스템 설정의 `default_execution_mode`를 따르고, `agent_dispatch_task`의 `auto`는 OpenCode 직통을 우선 시도한 뒤 CLI가 없으면 Claude 경유로 폴백한다. 사용자가 T3 Code 화면에서 지켜보거나 UI 프리뷰가 필요한 작업은 `t3_code`를 선택한다.
