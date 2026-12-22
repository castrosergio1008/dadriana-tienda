import { StoreLocations } from './StoreLocations';

type StoreCtaProps = {
  whatsappUrl?: string | null;
};

export function StoreCta(_props: StoreCtaProps) {
  return (
    <section aria-labelledby="stores-title" className="bg-surface pb-16 md:pb-20">
      <div className="bg-primary px-5 py-10 md:px-6 md:py-12 lg:px-8">
        <div className="mx-auto max-w-2xl text-center">
          <p className="text-sm font-semibold uppercase tracking-[0.14em] text-accent-soft">
            Nuestras tiendas
          </p>
          <h2 id="stores-title" className="mt-3 text-3xl text-white md:text-4xl">
            Visítanos en nuestras tiendas
          </h2>
          <div aria-hidden="true" className="mx-auto mt-4 h-px w-14 bg-accent-soft" />
        </div>
      </div>

      <div className="mx-auto w-full max-w-[var(--content-max)] px-5 md:px-6 lg:px-8">
        <p className="mx-auto mt-10 max-w-2xl text-center text-lg text-ink/85">
          Te esperamos para asesorarte y ayudarte a encontrar lo mejor para tu piel y tu cabello.
        </p>

        <div className="mt-12">
          <StoreLocations />
        </div>
      </div>
    </section>
  );
}
