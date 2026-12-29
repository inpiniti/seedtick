// error-classifier.test.ts
import { describe, expect, test } from 'bun:test';
import { ErrorClassifier } from '../src/domain/key-rotator/ErrorClassifier';
import type { ErrorCategory } from '../src/domain/types';

describe('ErrorClassifier', () => {
  const classifier = new ErrorClassifier();

  const testCases: [number, string, ErrorCategory][] = [
    [429, 'PerDay quota exceeded', 'daily_exhausted'],
    [429, 'per day limit reached', 'daily_exhausted'],
    [429, 'insufficient_quota', 'daily_exhausted'],
    [429, 'quota_limit_value exceeded', 'daily_exhausted'],
    [429, 'FreeUsageLimitError: Free usage limit reached', 'daily_exhausted'],
    [429, 'provider.free-limit: daily quota reached', 'daily_exhausted'],
    [429, 'BudgetLimitError: daily budget exhausted', 'daily_exhausted'],
    [429, 'Rate limit exceeded RPM', 'rpm_exceeded'],
    [429, 'RPM limit exceeded', 'rpm_exceeded'],
    [429, 'TPM token per minute', 'tpm_exceeded'],
    [429, 'tokens per minute exceeded', 'tpm_exceeded'],
    [400, 'context_length_exceeded', 'context_too_long'],
    [400, 'maximum context length exceeded', 'context_too_long'],
    [400, 'max output tokens exceeded', 'output_too_long'],
    [400, 'max_tokens limit reached', 'output_too_long'],
    [
      400,
      'Reasoning is mandatory for this endpoint and cannot be disabled.',
      'reasoning_mandatory',
    ],
    [400, 'content_filter violation', 'safety_filter'],
    [400, 'safety settings triggered', 'safety_filter'],
    [400, 'Upstream request failed: Model is unavailable.', 'model_not_found'],
    [402, 'Add credits to continue, or switch to a free model', 'insufficient_credits'],
    [402, '{"error":{"message":"Insufficient credits","code":402}}', 'insufficient_credits'],
    [
      402,
      "You've used today's Free usage. It resets in 15h 55m. Add a usage pack or choose a plan to keep going",
      'daily_exhausted',
    ],
    [401, 'Unauthorized', 'unauthorized'],
    [401, 'Invalid API key', 'unauthorized'],
    [403, 'Forbidden', 'forbidden'],
    [403, 'Access denied', 'forbidden'],
    [404, 'Model not found', 'model_not_found'],
    [404, 'The model does not exist', 'model_not_found'],
    [
      404,
      '0 endpoints out of 1 requested are available matching your guardrail restrictions',
      'provider_rejected',
    ],
    [422, 'reasoning_exhausted: empty content in response', 'reasoning_exhausted'],
    [502, '{"error":{"message":"403 Workspace access denied"}}', 'forbidden'],
    [502, 'Model is unavailable', 'model_not_found'],
    [
      502,
      '{"error":{"message":"provider.no-route (Model unavailable: openrouter/hy4-flash-free)"}}',
      'model_not_found',
    ],
    [400, 'provider.no-route (Model unavailable: openrouter/hy4-flash-free)', 'model_not_found'],
    [503, 'Model unavailable: openrouter/hy4-flash-free', 'model_not_found'],
    [
      502,
      '{"error":{"message":"provider.free-limit: Free usage limit reached. Try again in 15h 30m"}}',
      'daily_exhausted',
    ],
    [503, 'FreeUsageLimitError: daily quota exceeded, reset in 2h', 'daily_exhausted'],
    [502, 'Bad gateway', 'server_overloaded'],
    [503, 'Service unavailable', 'server_overloaded'],
    [503, 'Server overloaded', 'server_overloaded'],
    [504, 'Gateway timeout', 'timeout'],
    [504, 'Request timeout', 'timeout'],
  ];

  test.each(testCases)('HTTP %i + "%s" → %s', (status, body, expected) => {
    expect(classifier.classify(status, body)).toBe(expected);
  });

  test('알 수 없는 에러는 unknown 반환', () => {
    expect(classifier.classify(418, 'teapot')).toBe('unknown');
    expect(classifier.classify(500, 'internal error')).toBe('unknown');
  });
});
