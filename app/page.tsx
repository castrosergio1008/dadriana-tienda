import { BagProvider } from '@/components/BagProvider';
import { CuratedCarousel } from '@/components/CuratedCarousel';
import { HeroCopy } from '@/components/Hero';
import { HeroSectionDivider } from '@/components/HeroSectionDivider';
import { HomeStage } from '@/components/HomeStage';
import { PromoBar } from '@/components/PromoBar';
import { PrototypeHighlights } from '@/components/PrototypeHighlights';
import { SectionFrame } from '@/components/SectionFrame';
import { SiteFooter } from '@/components/SiteFooter';
import { SiteHeader } from '@/components/SiteHeader';
import { StoreCta } from '@/components/StoreCta';
import { loadHomeContent } from '@/lib/home-content';
import { getHomeMedia } from '@/lib/home-media';
import { generateHomeMetadata } from '@/lib/home-metadata';

// app_config changes must hide/show curated sections without a rebuild.
// Full-page CDN caching is traded for per-request server rendering (DD-HOME-19).
export const dynamic = 'force-dynamic';
export const revalidate = 0;

/**
 * DD-MEDIA-01 section 4.7.1: the Home resolves the effective media source at
 * request time. Because the route is `force-dynamic`, this reads the
 * `AppConfig.home_media_source` override without ever touching Postgres during
 * the build of the static routes.
 */
export const generateMetadata = generateHomeMetadata;

export default async function HomePage() {
  const content = await loadHomeContent();
  const media = await getHomeMedia();
  const whatsappNumber = content.whatsappUrl?.match(/wa\.me\/(\d+)/)?.[1] ?? null;

  return (
    <BagProvider whatsappNumber={whatsappNumber}>
      <PromoBar />
      <HomeStage
        slides={media.heroes}
        chrome={
          <SiteHeader
            navigation={content.navigation}
            whatsappUrl={content.whatsappUrl}
            logo={media.logo}
          />
        }
        heroCopy={<HeroCopy hero={content.hero} tone="on-light" />}
      >
        <HeroSectionDivider />
        <PrototypeHighlights
          items={
            content.selections.masVendidos.length > 0
              ? content.selections.masVendidos
              : media.highlights
          }
          showPrice={content.showPricesInHome}
        />
        <StoreCta whatsappUrl={content.whatsappUrl} />

        <SectionFrame visible={content.selections.masReferenciados.length > 0}>
          <CuratedCarousel
            id="mas-referenciados"
            title="Más referenciados"
            label="Más referenciados, selección de la tienda"
            items={content.selections.masReferenciados}
            showPrice={content.showPricesInHome}
          />
        </SectionFrame>
      </HomeStage>

      <SiteFooter
        navigation={content.navigation}
        socials={content.socials}
        legalLinks={content.legalLinks}
        logo={media.logo}
      />
    </BagProvider>
  );
}
