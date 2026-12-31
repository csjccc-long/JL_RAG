import CrystalizedBall from '@/components/crystalized-ball/CrystalizedBall';
import { RAGFlowAvatar } from '@/components/ragflow-avatar';
import { useIsDarkTheme } from '@/components/theme-provider';
import { Button } from '@/components/ui/button';
import { APP_NAME } from '@/constants/common';
import {
  useFetchUserInfo,
  useListTenant,
} from '@/hooks/use-user-setting-request';
import { cn } from '@/lib/utils';
import { TenantRole } from '@/pages/user-setting/constants';
import { Routes } from '@/routes';
import React, { useMemo } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { BellButton } from './bell-button';
import { DesktopNavbar, MobileNavbar } from './global-navbar';
import './header.css';
import ThemeButton from './theme-button';
import { useHeaderNavLayout } from './use-header-nav-layout';

const GITHUB_REPO_URL = 'https://github.com/csjccc-long/JL_RAG';
const FALLBACK_ACCENT_PRIMARY = '#00BEB4';

function resolveAccentPrimaryColor(): string {
  if (typeof window === 'undefined') return FALLBACK_ACCENT_PRIMARY;
  const raw = window
    .getComputedStyle(document.documentElement)
    .getPropertyValue('--accent-primary')
    .trim();
  if (!raw) return FALLBACK_ACCENT_PRIMARY;
  const channels = raw.split(/\s+/).filter(Boolean);
  if (channels.length >= 3) {
    return `rgb(${channels[0]}, ${channels[1]}, ${channels[2]})`;
  }
  return raw;
}

function GithubMarkIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2Z" />
    </svg>
  );
}

export function Header({
  className,
  ...props
}: React.HTMLAttributes<HTMLElement>) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const isDark = useIsDarkTheme();
  const accentPrimaryColor = useMemo(
    () => resolveAccentPrimaryColor(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isDark],
  );

  const {
    data: { avatar, nickname },
  } = useFetchUserInfo();

  const { data: tenantData } = useListTenant();
  const hasNotification = useMemo(
    () => tenantData?.some((x) => x.role === TenantRole.Invite),
    [tenantData],
  );

  const {
    headerRef,
    logoRef,
    expandedRightMeasureRef,
    navMeasureRef,
    isCompact,
  } = useHeaderNavLayout(`${hasNotification}`);

  return (
    <>
      <header
        ref={headerRef}
        key="app-navbar"
        className={cn(
          'w-full min-w-0 items-center gap-2 sm:gap-4',
          isCompact ? 'flex' : 'grid grid-cols-[1fr_auto_1fr]',
          className,
        )}
        {...props}
      >
        <div className="inline-flex shrink-0 items-center gap-2 justify-self-start">
          {isCompact && <MobileNavbar />}
          <div ref={logoRef} className="inline-flex shrink-0 items-center">
            <Link
              to={Routes.Root}
              aria-current={pathname === Routes.Root ? 'page' : undefined}
              className="group relative flex size-10 shrink-0 items-center justify-center"
            >
              {/* No tile: only the transparent mark, which bounces on hover. The
                  asset is a white body with dark grooves, so on a light page it is
                  inverted into a black body with white grooves. */}
              <img
                src={'/logo.svg?v=zhiliurag'}
                alt={`${APP_NAME} logo`}
                className="header-logo-mark size-10 dark:invert"
              />
            </Link>
          </div>
        </div>

        {!isCompact && (
          <div className="flex min-w-0 justify-center justify-self-center">
            <DesktopNavbar />
          </div>
        )}

        {isCompact && <div className="flex-1" aria-hidden />}

        <div
          className={cn(
            'flex shrink-0 items-center justify-end justify-self-end text-text-badge',
            isCompact ? 'gap-0.5' : 'gap-4',
          )}
          data-testid="auth-status"
        >
          <Button
            asChild
            variant="ghost"
            size="icon"
            className={cn(
              'size-10 shrink-0 rounded-full text-text-secondary transition-colors hover:text-text-primary',
              !isCompact && '!size-8',
            )}
          >
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`${APP_NAME} GitHub`}
              title={`${APP_NAME} GitHub`}
            >
              <GithubMarkIcon className="size-5" />
            </a>
          </Button>

          {!isCompact && hasNotification && (
            <BellButton className="!size-8" />
          )}

          <ThemeButton className={cn(!isCompact && '!size-8')} />

          <Link
            to={Routes.UserSetting}
            aria-label={nickname ? `${nickname} - User settings` : 'User settings'}
            className={cn(
              'group relative flex size-10 shrink-0 items-center justify-center rounded-full outline-none transition-shadow',
              'focus-visible:ring-2 focus-visible:ring-accent-primary/70 focus-visible:ring-offset-2 focus-visible:ring-offset-bg-base',
              !isCompact && 'ms-3',
            )}
            data-testid="settings-entrypoint"
            onClick={(event) => {
              if (
                event.defaultPrevented ||
                event.button !== 0 ||
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                event.altKey ||
                event.detail === 0
              ) {
                return;
              }
              event.preventDefault();
              window.setTimeout(() => navigate(Routes.UserSetting), 420);
            }}
          >
            <span aria-hidden className="pointer-events-none block size-10">
              <CrystalizedBall
                preset="plasma"
                color={accentPrimaryColor}
                theme={isDark ? 'dark' : 'light'}
                size={0.7}
                crackle={0.85}
                fill={0.5}
                interactive
                hoverStrength={0.7}
                strands={6}
                flares={0.65}
                glow={0.9}
                sparks={0.6}
                particleCount={15000}
                motion="rise"
                particleShape="square"
                depth={0.6}
                sway={0.5}
                twinkle={0.5}
                haze={0.7}
                dustSpeed={1}
                speed={1}
                intro
                paused={false}
                burstOnClick
              />
            </span>
          </Link>
        </div>
      </header>

      <div
        className="pointer-events-none invisible fixed -left-[9999px] top-0"
        aria-hidden
      >
        <div ref={navMeasureRef}>
          <DesktopNavbar effects={false} />
        </div>
        <div
          ref={expandedRightMeasureRef}
          className="inline-flex shrink-0 items-center justify-end gap-4 text-text-badge"
        >
          <Button variant="ghost" size="icon" className="!size-8 rounded-full">
            <GithubMarkIcon className="size-5" />
          </Button>
          <ThemeButton className="!size-8" />
          {hasNotification && <BellButton className="!size-8" />}
          <div className="relative ms-3 flex size-10 shrink-0 items-center justify-center">
            <RAGFlowAvatar
              name={nickname}
              avatar={avatar}
              isPerson
              className="size-8"
            />
          </div>
        </div>
      </div>
    </>
  );
}
