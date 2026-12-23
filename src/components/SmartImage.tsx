import { useState } from 'react';
import { Home } from 'lucide-react';

interface SmartImageProps {
  src: string;
  alt: string;
  className?: string;
  fallbackLabel?: string;
  priority?: boolean; // first-screen image: load right away
}

export function SmartImage({ src, alt, className = '', fallbackLabel, priority = false }: SmartImageProps) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-slate-800 via-[#131d33] to-slate-900 text-slate-300 ${className}`}
        role="img"
        aria-label={alt}
      >
        <Home className="h-8 w-8 text-amber-500/70 mb-2" />
        <span className="text-xs font-medium tracking-wide px-3 text-center text-slate-400">
          {fallbackLabel || alt}
        </span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      loading={priority ? 'eager' : 'lazy'}
      decoding="async"
      {...(priority ? { fetchPriority: 'high' as const } : {})}
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
