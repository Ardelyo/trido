import React from 'react';
import { safeImageSource } from '../utils/safeImage';

/** The `img` of rendered Markdown: pictures from unknown sites are named, not fetched. */
export const SafeImage = ({ node: _node, src, alt, ...props }: React.ImgHTMLAttributes<HTMLImageElement> & { node?: unknown }) => {
  const safe = safeImageSource(src);
  return safe
    ? <img src={safe} alt={alt || ''} referrerPolicy="no-referrer" {...props} />
    : <span className="text-sm text-ink/65">[Gambar dari situs lain tidak dimuat{alt ? `: ${alt}` : ''}]</span>;
};
