import { type ClassValue, clsx } from "clsx"

export function cn(...inputs: ClassValue[]) {
  return clsx(inputs)
}

/**
 * Convert URL parameter value from dashed format to spaced format
 * Example: "very-satisfied" -> "very satisfied"
 */
export function formatAnswerValue(value: string): string {
  return value.replace(/-/g, ' ')
}

/**
 * Quote a CSV cell. Text from the public could start with a formula, so stop
 * spreadsheets from running it.
 */
export function csvCell(value: string | number): string {
  const text = String(value)
  return `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`
}

/**
 * Format date to a readable string
 */
export function formatDate(date: string | Date): string {
  return new Date(date).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}
