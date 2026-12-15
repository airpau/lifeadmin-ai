import { Facebook, Instagram, Linkedin, Music2 } from 'lucide-react';

export default function SocialLinks({ compact = false }: { compact?: boolean }) {
  const linkProps = compact ? {} : { target: '_blank', rel: 'noopener noreferrer' };
  return (
    <>
      <a href="https://x.com/PaybackerUK" aria-label="X" {...linkProps}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M3 3h5.9l4.5 6.3L19 3h2l-6.7 7.5L22 21h-6l-5-6.9L4.8 21h-2l7.3-8.1L3 3Zm3 1.5 11 15h2l-11-15H6Z" />
        </svg>
      </a>
      <a href="https://www.linkedin.com/company/112575954/" aria-label="LinkedIn" {...linkProps}><Linkedin size={16} aria-hidden /></a>
      <a href="https://www.instagram.com/paybacker.co.uk/" aria-label="Instagram" {...linkProps}><Instagram size={16} aria-hidden /></a>
      {!compact && (
        <>
          <a href="https://www.facebook.com/profile.php?id=61579563073310" aria-label="Facebook" {...linkProps}><Facebook size={16} aria-hidden /></a>
          <a href="https://www.tiktok.com/@paybacker.co.uk" aria-label="TikTok" {...linkProps}><Music2 size={16} aria-hidden /></a>
        </>
      )}
    </>
  );
}
