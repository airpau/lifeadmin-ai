import { ImageResponse } from 'next/og';
import { SHARE_IMAGE } from '@/lib/site-meta';

export const alt = SHARE_IMAGE.alt;
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function Image() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-start',
          justifyContent: 'center',
          padding: '80px',
          backgroundColor: '#0b1220',
          backgroundImage: 'linear-gradient(115deg, #0b1220 46%, #134e4a 100%)',
          position: 'relative',
          overflow: 'hidden',
        }}
      >
        {/* Content overlay */}
        <div style={{ display: 'flex', flexDirection: 'column', position: 'relative', maxWidth: '1020px' }}>
          {/* Logo */}
          <div style={{ display: 'flex', alignItems: 'center', marginBottom: '24px' }}>
            <span style={{ fontSize: '44px', fontWeight: 800, color: '#ffffff' }}>Pay</span>
            <span style={{ fontSize: '44px', fontWeight: 800, color: '#34D399' }}>backer</span>
          </div>

          {/* Headline */}
          <div
            style={{
              fontSize: '52px',
              fontWeight: 700,
              color: '#ffffff',
              lineHeight: 1.15,
              marginBottom: '20px',
              display: 'flex',
            }}
          >
            Spot unfair bills. Make your case.
          </div>

          {/* Subheadline */}
          <div
            style={{
              fontSize: '22px',
              color: '#94a3b8',
              lineHeight: 1.5,
              marginBottom: '36px',
              display: 'flex',
            }}
          >
            Track subscriptions by email and draft a free UK complaint letter.
          </div>

          {/* Stats row */}
          <div style={{ display: 'flex', gap: '40px' }}>
            {[
              { value: '01', label: 'Check your case' },
              { value: '02', label: 'Review your draft' },
              { value: '03', label: 'Send it to your provider' },
            ].map((stat) => (
              <div key={stat.label} style={{ display: 'flex', flexDirection: 'column' }}>
                <span style={{ fontSize: '28px', fontWeight: 700, color: '#34D399' }}>{stat.value}</span>
                <span style={{ fontSize: '13px', color: '#cbd5e1', marginTop: '2px' }}>{stat.label}</span>
              </div>
            ))}
          </div>
        </div>

        {/* URL bottom left */}
        <div
          style={{
            position: 'absolute',
            bottom: '32px',
            left: '80px',
            fontSize: '16px',
            color: '#94a3b8',
            display: 'flex',
          }}
        >
          paybacker.co.uk
        </div>
      </div>
    ),
    { ...size }
  );
}
