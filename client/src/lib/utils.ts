/**
 * @file utils.ts
 * @description Утилита объединения и дедупликации Tailwind CSS классов для компонентов shadcn/ui.
 */
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
