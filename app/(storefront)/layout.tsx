import { BagProvider } from '@/components/BagProvider';
import { PromoBar } from '@/components/PromoBar';
import { SiteFooter } from '@/components/SiteFooter';
import { SiteHeader } from '@/components/SiteHeader';
import { loadHomeContent } from '@/lib/home-content';
import { getHomeMedia } from '@/lib/home-media';

// Standard store pages share the fixed promo bar and header. The Home keeps its
// own composition (header inside HomeStage) and admin stays outside this route
// group, so neither inherits this shell. Keep the same freshness contract as
// the Home page because the navigation, logo and WhatsApp URL use the same
// request-time loaders.
export const dynamic = 'force-dynamic';
export const revalidate = 0;

export default async function StorefrontLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const [content, media] = await Promise.all([loadHomeContent(), getHomeMedia()]);
  const whatsappNumber = content.whatsappUrl?.match(/wa\.me\/(\d+)/)?.[1] ?? null;

  return (
    <BagProvider whatsappNumber={whatsappNumber}>
      <PromoBar />
      <SiteHeader
        navigation={content.navigation}
        whatsappUrl={content.whatsappUrl}
        logo={media.logo}
      />
      {/* Reserves the fixed promo bar + header height (same class as HomeStage). */}
      <div aria-hidden="true" className="home-stage__chrome" />
      {children}
      <SiteFooter
        navigation={content.navigation}
        socials={content.socials}
        legalLinks={content.legalLinks}
        logo={media.logo}
      />
    </BagProvider>
  );
}
