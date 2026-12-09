import React from 'react';
import { twMerge } from 'tailwind-merge';

/**
 * Trido's buttons. Every button in the app should come from here, so size, focus and colour are
 * decided once.
 *
 * Size is not a prop that shrinks: a button is at least --hit tall (44 px while preparing a
 * lesson, 56 px in Kelas mode, set by [data-density] on the root; see index.css). There is no
 * "small" button, because a control a teacher cannot hit with a finger is a bug.
 *
 * Hierarchy: one `primary` per view. Everything else is `secondary` or `ghost`.
 */
export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

const BASE =
  'inline-flex items-center justify-center gap-2 font-semibold text-sm leading-none whitespace-nowrap select-none cursor-pointer '
  + 'transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sun focus-visible:ring-offset-2 '
  + 'disabled:opacity-50 disabled:pointer-events-none';

const VARIANT: Record<ButtonVariant, string> = {
  primary: 'bg-trido text-white hover:bg-trido-deep active:bg-trido-deep',
  secondary: 'bg-white text-ink border border-ink/15 hover:bg-ink/5 active:bg-ink/10',
  ghost: 'bg-transparent text-ink/80 hover:bg-ink/5 hover:text-ink active:bg-ink/10',
  danger: 'bg-rose-600 text-white hover:bg-rose-700 active:bg-rose-700',
};

/** The class list for a button, for the rare element that cannot be a <button> (a label, a link). */
export function buttonClass(variant: ButtonVariant = 'secondary', extra = ''): string {
  // twMerge lets a caller's classes win over the defaults ("hidden sm:inline-flex" really hides it).
  return twMerge(BASE, VARIANT[variant], 'min-h-(--hit) px-4 rounded-full', extra);
}

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  /** An icon before the label. */
  icon?: React.ReactNode;
  /** The button is on (a drawer is open, a tool is chosen). Read by screen readers. */
  pressed?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', icon, pressed, className = '', type = 'button', children, ...rest }, ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-pressed={pressed}
      className={buttonClass(variant, className)}
      {...rest}
    >
      {icon}
      {children}
    </button>
  );
});

export interface IconButtonProps extends Omit<ButtonProps, 'children' | 'icon'> {
  /** What the button does. Required: an icon alone says nothing to a screen reader. */
  label: string;
  icon: React.ReactNode;
}

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { variant = 'ghost', label, icon, pressed, className = '', type = 'button', ...rest }, ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      className={twMerge(BASE, VARIANT[variant], 'size-(--hit) shrink-0 rounded-full', className)}
      {...rest}
    >
      {icon}
    </button>
  );
});
