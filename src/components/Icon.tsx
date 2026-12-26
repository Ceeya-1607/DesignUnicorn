import { addCollection, Icon as IconifyIcon } from '@iconify/react';
import tablerSubset from '../lib/tablerSubset.json';

// Register locally bundled Tabler Icons subset (MIT License — https://github.com/tabler/tabler-icons).
addCollection(tablerSubset);

export type IconName = keyof typeof tablerSubset.icons;

export const BUNDLED_ICON_NAMES = Object.keys(tablerSubset.icons) as IconName[];

interface IconProps {
  name: IconName;
  size?: number;
  className?: string;
  label?: string;
}

export function Icon({ name, size = 18, className = '', label }: IconProps) {
  return (
    <IconifyIcon
      icon={`tabler:${name}`}
      width={size}
      height={size}
      className={`shrink-0 ${className}`}
      aria-hidden={label ? undefined : true}
      aria-label={label}
      role={label ? 'img' : undefined}
    />
  );
}
