import { APP_LINKS } from '@/lib/links';
import { SiApple, SiGoogleplay } from 'react-icons/si';

interface StoreBadgeProps {
  platform: 'ios' | 'android';
  className?: string;
}

export function StoreBadge({ platform, className = '' }: StoreBadgeProps) {
  const isIOS = platform === 'ios';
  const href = isIOS ? APP_LINKS.ios : APP_LINKS.android;
  const Icon = isIOS ? SiApple : SiGoogleplay;
  const topText = isIOS ? 'Download on the' : 'GET IT ON';
  const bottomText = isIOS ? 'App Store' : 'Google Play';

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={`flex items-center gap-3 bg-black text-white px-5 py-2.5 rounded-xl hover:scale-105 transition-transform duration-200 active:scale-95 shadow-lg ${className}`}
    >
      <Icon className="text-3xl" />
      <div className="flex flex-col text-left">
        <span className="text-[10px] leading-tight font-medium uppercase tracking-wider text-gray-300">
          {topText}
        </span>
        <span className="text-lg leading-tight font-semibold tracking-tight -mt-0.5">
          {bottomText}
        </span>
      </div>
    </a>
  );
}
