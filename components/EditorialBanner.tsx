import Image from 'next/image';

import type { HomeMediaBanner } from '@/lib/home-media';

const APPROVED_SLOGAN = 'Belleza para tu piel y tu cabello';

type EditorialBannerProps = {
  /**
   * Editorial banners assigned in the admin. An empty list keeps the approved
   * static composition (slogan + CTA); an assigned banner adds its image while
   * preserving that copy (DD-MEDIA-01 section 4.6.2).
   */
  banners?: readonly HomeMediaBanner[];
};

function StaticBanner() {
  return (
    <section
      aria-labelledby="editorial-title"
      data-surface="dark"
      className="bg-primary text-white"
    >
      <div className="mx-auto grid w-full max-w-[var(--content-max)] gap-8 px-5 py-16 md:grid-cols-[1fr_auto] md:items-center md:px-6 md:py-20 lg:px-8">
        <div>
          <p className="text-sm font-semibold uppercase tracking-[0.08em] text-accent-soft">
            D&apos;Adriana
          </p>
          <div aria-hidden="true" className="my-5 h-px w-16 bg-accent" />
          <h2 id="editorial-title" className="max-w-3xl text-3xl md:text-4xl lg:text-5xl">
            {APPROVED_SLOGAN}
          </h2>
        </div>
        <a
          href="/tiendas"
          className="inline-flex w-fit items-center rounded-pill border border-white px-6 py-3 font-semibold text-white transition-colors duration-200 hover:bg-white hover:text-ink"
        >
          Conoce nuestras tiendas
        </a>
      </div>
    </section>
  );
}

function AssignedBanner({
  banner,
  priority,
}: {
  banner: HomeMediaBanner;
  priority: boolean;
}) {
  return (
    <section
      aria-labelledby={`editorial-title-${banner.id}`}
      data-surface="dark"
      className="bg-primary text-white"
    >
      <div className="mx-auto grid w-full max-w-[var(--content-max)] gap-8 px-5 py-16 md:grid-cols-2 md:items-center md:px-6 md:py-20 lg:px-8">
        <div className="relative aspect-[4/3] w-full overflow-hidden rounded-card">
          <Image
            src={banner.src}
            alt={banner.alt || APPROVED_SLOGAN}
            fill
            sizes="(min-width: 768px) 50vw, 100vw"
            priority={priority}
            className="object-cover"
          />
        </div>
        <div>
          <p className="text-sm font-semibold uppercase tracking-[0.08em] text-accent-soft">
            D&apos;Adriana
          </p>
          <div aria-hidden="true" className="my-5 h-px w-16 bg-accent" />
          <h2
            id={`editorial-title-${banner.id}`}
            className="max-w-3xl text-3xl md:text-4xl lg:text-5xl"
          >
            {APPROVED_SLOGAN}
          </h2>
          <a
            href="/tiendas"
            className="mt-8 inline-flex w-fit items-center rounded-pill border border-white px-6 py-3 font-semibold text-white transition-colors duration-200 hover:bg-white hover:text-ink"
          >
            Conoce nuestras tiendas
          </a>
        </div>
      </div>
    </section>
  );
}

export function EditorialBanner({ banners = [] }: EditorialBannerProps) {
  if (banners.length === 0) return <StaticBanner />;
  return (
    <>
      {banners.map((banner, index) => (
        <AssignedBanner key={banner.id} banner={banner} priority={index === 0} />
      ))}
    </>
  );
}
