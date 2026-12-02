import React from 'react';
import { Moon, Sun } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { useTheme } from '../../context/ThemeContext';
import { cn } from '../../lib/utils';

interface ThemeToggleProps {
  variant?: 'icon' | 'segmented';
  compactMobile?: boolean;
  className?: string;
}

export const ThemeToggle: React.FC<ThemeToggleProps> = ({
  variant = 'segmented',
  compactMobile = false,
  className,
}) => {
  const { theme, setTheme, toggleTheme } = useTheme();
  const { t } = useLanguage();

  if (variant === 'icon') {
    const nextLabel = theme === 'dark' ? t.common.switchToLight : t.common.switchToDark;
    return (
      <button
        type="button"
        onClick={toggleTheme}
        aria-label={nextLabel}
        title={nextLabel}
        className={cn(
          'inline-flex items-center justify-center rounded-lg border transition-colors cursor-pointer shrink-0',
          'min-h-[38px] min-w-[38px] sm:min-h-[34px] sm:min-w-[34px]',
          'bg-zinc-100 dark:bg-[#09090b] border-zinc-200 dark:border-[#27272a]',
          'hover:border-zinc-400 dark:hover:border-zinc-600 text-zinc-700 dark:text-zinc-200',
          className
        )}
      >
        {theme === 'dark' ? (
          <Sun className="w-4 h-4 text-amber-400" />
        ) : (
          <Moon className="w-4 h-4 text-emerald-700" />
        )}
      </button>
    );
  }

  const hasDisplayOverride = Boolean(
    className && /(?:^|\s)(?:hidden|block|inline-block|flex|inline-flex|grid)\b/.test(className)
  );

  return (
    <div
      role="group"
      aria-label={t.common.themeLabel}
      className={cn(
        !hasDisplayOverride && 'inline-flex',
        'items-center p-0.5 rounded-lg bg-zinc-100/95 dark:bg-[#09090b]/90 border border-zinc-200 dark:border-[#27272a] shrink-0',
        compactMobile ? 'gap-0.5 sm:gap-1' : 'gap-1',
        className
      )}
    >
      <button
        type="button"
        onClick={() => setTheme('light')}
        aria-pressed={theme === 'light'}
        className={cn(
          'inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0',
          compactMobile
            ? 'px-2 py-1 text-[11px] sm:text-xs'
            : 'px-2.5 py-1.5 text-xs',
          theme === 'light'
            ? 'bg-[#22c55e] text-zinc-950 font-semibold shadow-xs'
            : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
        )}
      >
        <Sun className="w-3.5 h-3.5 shrink-0" />
        <span>{t.common.lightMode}</span>
      </button>
      <button
        type="button"
        onClick={() => setTheme('dark')}
        aria-pressed={theme === 'dark'}
        className={cn(
          'inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0',
          compactMobile
            ? 'px-2 py-1 text-[11px] sm:text-xs'
            : 'px-2.5 py-1.5 text-xs',
          theme === 'dark'
            ? 'bg-[#22c55e] text-zinc-950 font-semibold shadow-xs'
            : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
        )}
      >
        <Moon className="w-3.5 h-3.5 shrink-0" />
        <span>{t.common.darkMode}</span>
      </button>
    </div>
  );
};
