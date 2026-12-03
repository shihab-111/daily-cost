import React from 'react';
import { Moon, Sun } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { useTheme } from '../../context/ThemeContext';
import { cn } from '../../lib/utils';

interface ThemeToggleProps {
  className?: string;
  compactMobile?: boolean;
  variant?: 'segmented' | 'icon';
}

export const ThemeToggle: React.FC<ThemeToggleProps> = ({
  className,
  compactMobile = false,
  variant = 'segmented',
}) => {
  const { theme, isDark, setTheme, toggleTheme } = useTheme();
  const { t } = useLanguage();

  if (variant === 'icon' && !compactMobile) {
    return (
      <button
        type="button"
        onClick={toggleTheme}
        aria-label={isDark ? `${t.common.themeLabel}: ${t.common.lightMode}` : `${t.common.themeLabel}: ${t.common.darkMode}`}
        title={isDark ? t.common.lightMode : t.common.darkMode}
        className={cn(
          'min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg bg-[#09090b]/90 border border-[#4ade80]/20 text-zinc-200 hover:text-zinc-100 transition-colors cursor-pointer shrink-0',
          className
        )}
      >
        {isDark ? (
          <Sun className="w-4 h-4 text-amber-300" aria-hidden="true" />
        ) : (
          <Moon className="w-4 h-4 text-[#4ade80]" aria-hidden="true" />
        )}
      </button>
    );
  }

  if (compactMobile) {
    return (
      <div className={cn('inline-flex items-center shrink-0', className)}>
        {/* Single icon button on narrow mobile screens (< 640px) */}
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={isDark ? `${t.common.themeLabel}: ${t.common.lightMode}` : `${t.common.themeLabel}: ${t.common.darkMode}`}
          title={isDark ? t.common.lightMode : t.common.darkMode}
          className="sm:hidden min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg bg-[#09090b]/90 border border-[#4ade80]/20 text-zinc-200 hover:text-zinc-100 transition-colors cursor-pointer shrink-0"
        >
          {isDark ? (
            <Sun className="w-4 h-4 text-amber-300" aria-hidden="true" />
          ) : (
            <Moon className="w-4 h-4 text-[#4ade80]" aria-hidden="true" />
          )}
        </button>

        {/* Full segmented switch on sm+ */}
        <div
          role="group"
          aria-label={t.common.themeLabel}
          className="hidden sm:inline-flex items-center gap-1 p-0.5 rounded-lg bg-[#09090b]/90 border border-[#4ade80]/20 shrink-0"
        >
          <button
            type="button"
            onClick={() => setTheme('dark')}
            aria-pressed={theme === 'dark'}
            title={t.common.darkMode}
            className={cn(
              'inline-flex items-center gap-1 px-2 py-1 text-xs rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0',
              theme === 'dark'
                ? 'bg-[#22c55e] text-zinc-950 font-semibold'
                : 'text-zinc-400 hover:text-zinc-100'
            )}
          >
            <Moon className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span>{t.common.darkMode}</span>
          </button>
          <button
            type="button"
            onClick={() => setTheme('light')}
            aria-pressed={theme === 'light'}
            title={t.common.lightMode}
            className={cn(
              'inline-flex items-center gap-1 px-2 py-1 text-xs rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0',
              theme === 'light'
                ? 'bg-[#22c55e] text-zinc-950 font-semibold'
                : 'text-zinc-400 hover:text-zinc-100'
            )}
          >
            <Sun className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span>{t.common.lightMode}</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      role="group"
      aria-label={t.common.themeLabel}
      className={cn(
        'inline-flex items-center gap-1 p-0.5 rounded-lg bg-[#09090b]/90 border border-[#4ade80]/20 shrink-0',
        className
      )}
    >
      <button
        type="button"
        onClick={() => setTheme('dark')}
        aria-pressed={theme === 'dark'}
        className={cn(
          'flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1 text-xs rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0',
          theme === 'dark'
            ? 'bg-[#22c55e] text-zinc-950 font-semibold'
            : 'text-zinc-400 hover:text-zinc-100'
        )}
      >
        <Moon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{t.common.darkMode}</span>
      </button>
      <button
        type="button"
        onClick={() => setTheme('light')}
        aria-pressed={theme === 'light'}
        className={cn(
          'flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1 text-xs rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0',
          theme === 'light'
            ? 'bg-[#22c55e] text-zinc-950 font-semibold'
            : 'text-zinc-400 hover:text-zinc-100'
        )}
      >
        <Sun className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{t.common.lightMode}</span>
      </button>
    </div>
  );
};
