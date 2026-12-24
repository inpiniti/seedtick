export function cn(...inputs: unknown[]): string {
  return inputs.filter((value): value is string => typeof value === 'string' && value !== '').join(' ');
}
