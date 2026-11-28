import { useEffect, useState } from 'react';
import {
  getBrandLogoPath,
  getBrandSpec,
  resolveCustomEntityLogoUrl,
  type LogoVariant,
} from '../../utils/branding';

interface BrandLogoProps {
  entityId?: string;
  variant?: LogoVariant;
  className?: string;
  imgClassName?: string;
  alt?: string;
  customUrl?: string;
}

export function BrandLogo({
  entityId = 'group',
  variant = 'light',
  className = '',
  imgClassName = 'max-h-full max-w-full object-contain',
  alt,
  customUrl,
}: BrandLogoProps) {
  const [failed, setFailed] = useState(false);
  const spec = getBrandSpec(entityId);
  const resolvedCustomUrl = resolveCustomEntityLogoUrl(entityId, customUrl, variant);
  const src = resolvedCustomUrl || getBrandLogoPath(entityId, variant);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (failed) {
    return (
      <span
        className={`inline-flex items-center justify-center font-display font-bold tracking-tight ${
          variant === 'light' ? 'text-[#19283E]' : 'text-white'
        } ${className}`}
      >
        {spec.label}
      </span>
    );
  }

  return (
    <div className={`inline-flex items-center justify-center shrink-0 ${className}`}>
      <img
        src={src}
        alt={alt ?? `Logo ${spec.label}`}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={imgClassName}
      />
    </div>
  );
}

export function ArenaSymbol({
  className = 'h-9 w-9',
  color = '#C9A125',
  opacity = 1,
  label,
}: {
  className?: string;
  color?: string;
  opacity?: number;
  label?: string;
}) {
  return (
    <svg
      viewBox="0 0 1000 1000"
      fill="none"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={className}
      style={{ opacity }}
    >
      <line
        x1="517"
        y1="300"
        x2="283"
        y2="699"
        stroke={color}
        strokeWidth="238"
        strokeLinecap="round"
      />
      <circle cx="760" cy="695" r="119" fill={color} />
    </svg>
  );
}

export function ArenaMonogram({
  className = 'h-9 w-9',
  color = '#C9A125',
  opacity = 1,
  label,
}: {
  className?: string;
  color?: string;
  opacity?: number;
  label?: string;
}) {
  return <ArenaSymbol className={className} color={color} opacity={opacity} label={label} />;
}
